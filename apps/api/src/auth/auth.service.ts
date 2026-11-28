import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type {
  LoginRequest,
  RegisterRequest,
  RegisterResponse,
  SessionResponse,
} from '@growthpilot/contracts';
import { recordAudit, schema, withUser, type Database } from '@growthpilot/db';
import {
  ConflictError,
  ForbiddenError,
  UnauthenticatedError,
  uuidv7,
  type Clock,
} from '@growthpilot/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';

import { isUniqueViolation } from '../database-errors.js';
import { AUTH_SETTINGS, CLOCK, DATABASE } from '../tokens.js';
import { hashPassword, needsRehash, verifyPassword } from './password.js';
import { RateLimiter } from './rate-limiter.js';
import type { AuthSettings } from './settings.js';
import { createSessionToken, hashSessionToken } from './tokens.js';

const { users, sessions, memberships, tenants } = schema;

const INVALID_CREDENTIALS = 'Invalid email or password';
/** Idle expiry is rewritten at most this often, to avoid a write on every request. */
const IDLE_REFRESH_MS = 60_000;

export interface ClientInfo {
  readonly ip: string;
  readonly userAgent: string | undefined;
}

/** The verified caller of a request. */
export interface Principal {
  readonly sessionId: string;
  readonly sessionToken: string;
  readonly userId: string;
  readonly email: string;
  readonly activeTenantId: string | null;
  readonly expiresAt: Date;
}

export interface NewSession {
  readonly token: string;
  readonly expiresAt: Date;
}

/** The only module that reads or writes `users` and `sessions`. */
@Injectable()
export class AuthService {
  /** Verified against when the account does not exist, so timing does not reveal it. */
  private readonly decoyHash = hashPassword(createSessionToken());

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AUTH_SETTINGS) private readonly settings: AuthSettings,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  async register(input: RegisterRequest, client: ClientInfo): Promise<RegisterResponse> {
    if (!this.settings.registrationEnabled) {
      throw new ForbiddenError('Registration is disabled');
    }
    await this.limiter.consume('register', client.ip);
    const userId = uuidv7();
    const passwordHash = await hashPassword(input.password);
    try {
      await this.database.db.transaction(async (tx) => {
        await tx.insert(users).values({ id: userId, email: input.email, passwordHash });
        await recordAudit(tx, {
          actorKind: 'user',
          actorId: userId,
          action: 'auth.user_registered',
          ip: client.ip,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError('Unable to register with these details');
      }
      throw error;
    }
    return { userId, email: input.email };
  }

  async login(
    input: LoginRequest,
    client: ClientInfo,
    previousToken: string | undefined,
  ): Promise<{ session: NewSession; userId: string; activeTenantId: string | null }> {
    await this.limiter.consume('login', client.ip);
    await this.limiter.beginAccountAttempt(input.email);

    const [user] = await this.database.db.select().from(users).where(eq(users.email, input.email));
    const matches = await verifyPassword(
      input.password,
      user?.passwordHash ?? (await this.decoyHash),
    );

    if (!user || !matches || user.status !== 'ACTIVE') {
      await recordAudit(this.database.db, {
        actorKind: 'user',
        actorId: user?.id ?? null,
        action: 'auth.login_failed',
        metadata: { emailHash: createHash('sha256').update(input.email).digest('hex') },
        ip: client.ip,
      });
      throw new UnauthenticatedError(INVALID_CREDENTIALS);
    }
    await this.limiter.clearAccount(input.email);

    if (needsRehash(user.passwordHash)) {
      const passwordHash = await hashPassword(input.password);
      await this.database.db.update(users).set({ passwordHash }).where(eq(users.id, user.id));
    }

    // Rotation: whatever session the browser presented stops working.
    if (previousToken) await this.revokeByToken(previousToken);

    const [first] = await this.membershipsOf(user.id);
    const activeTenantId = first?.tenantId ?? null;
    const session = await this.createSession(user.id, activeTenantId, client);
    await recordAudit(this.database.db, {
      actorKind: 'user',
      actorId: user.id,
      action: 'auth.login_succeeded',
      ip: client.ip,
    });
    return { session, userId: user.id, activeTenantId };
  }

  /**
   * Replaces the caller's session after a change of privilege. The new session
   * keeps the original absolute expiry, so rotating never extends a sign-in.
   */
  async rotate(
    principal: Principal,
    activeTenantId: string,
    client: ClientInfo,
  ): Promise<NewSession> {
    await this.revokeByToken(principal.sessionToken);
    return this.createSession(principal.userId, activeTenantId, client, principal.expiresAt);
  }

  private async createSession(
    userId: string,
    activeTenantId: string | null,
    client: ClientInfo,
    absoluteExpiry?: Date,
  ): Promise<NewSession> {
    const token = createSessionToken();
    const now = this.clock();
    const expiresAt = absoluteExpiry ?? new Date(now + this.settings.sessionAbsoluteMs);
    await this.database.db.insert(sessions).values({
      id: uuidv7(),
      userId,
      tokenHash: hashSessionToken(token),
      activeTenantId,
      expiresAt,
      idleExpiresAt: this.idleExpiry(now, expiresAt),
      ip: client.ip,
      userAgent: client.userAgent?.slice(0, 256) ?? null,
    });
    return { token, expiresAt };
  }

  /** Resolves a session token to its user, or undefined if it is not usable. */
  async authenticate(token: string): Promise<Principal | undefined> {
    const [row] = await this.database.db
      .select({ session: sessions, email: users.email, status: users.status })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hashSessionToken(token)), isNull(sessions.revokedAt)));
    if (row?.status !== 'ACTIVE') return undefined;

    const now = this.clock();
    const { session } = row;
    if (now >= session.expiresAt.getTime() || now >= session.idleExpiresAt.getTime()) {
      return undefined;
    }
    const extended = this.idleExpiry(now, session.expiresAt);
    if (extended.getTime() - session.idleExpiresAt.getTime() >= IDLE_REFRESH_MS) {
      await this.database.db
        .update(sessions)
        .set({ idleExpiresAt: extended })
        .where(and(eq(sessions.id, session.id), isNull(sessions.revokedAt)));
    }
    return {
      sessionId: session.id,
      sessionToken: token,
      userId: session.userId,
      email: row.email,
      activeTenantId: session.activeTenantId,
      expiresAt: session.expiresAt,
    };
  }

  async logout(principal: Principal, client: ClientInfo): Promise<void> {
    await this.revokeByToken(principal.sessionToken);
    await recordAudit(this.database.db, {
      actorKind: 'user',
      actorId: principal.userId,
      action: 'auth.logout',
      ip: client.ip,
    });
  }

  async revokeByToken(token: string): Promise<void> {
    await this.database.db
      .update(sessions)
      .set({ revokedAt: new Date(this.clock()) })
      .where(and(eq(sessions.tokenHash, hashSessionToken(token)), isNull(sessions.revokedAt)));
  }

  async describe(
    user: { id: string; email: string },
    activeTenantId: string | null,
  ): Promise<SessionResponse> {
    const list = await this.membershipsOf(user.id);
    return {
      user: { id: user.id, email: user.email },
      memberships: list,
      // A tenant the user has since left is never reported as active.
      activeTenantId: list.some((m) => m.tenantId === activeTenantId) ? activeTenantId : null,
    };
  }

  membershipsOf(userId: string): Promise<SessionResponse['memberships']> {
    return withUser(this.database.db, userId, (tx) =>
      tx
        .select({
          tenantId: memberships.tenantId,
          tenantName: tenants.name,
          role: memberships.role,
        })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .where(eq(memberships.userId, userId))
        .orderBy(asc(memberships.createdAt), asc(memberships.id)),
    );
  }

  private idleExpiry(now: number, absolute: Date): Date {
    return new Date(Math.min(now + this.settings.sessionIdleMs, absolute.getTime()));
  }
}
