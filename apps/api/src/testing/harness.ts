// Test support (not part of production builds): the API against a throwaway
// database and an isolated Redis namespace.
import { randomBytes } from 'node:crypto';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { AGENTS } from '@growthpilot/agents';
import { createTaskQueue, syncAgentDefinitions } from '@growthpilot/control-plane';
import { createDatabase, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import type { Role } from '@growthpilot/contracts';
import { createFakeClock, createLogger, uuidv7, type FakeClock } from '@growthpilot/shared';
import { testStackEnv } from '@growthpilot/testing';
import { Redis } from 'ioredis';
import pg from 'pg';
import request from 'supertest';

import { DEFAULT_LIMITS, type AuthSettings } from '../auth/settings.js';
import { createApp } from '../create-app.js';

export const ORIGIN = 'http://app.test';
export const PASSWORD = 'correct horse battery staple';
/** The harness uses Secure cookies, as production does. */
export const SESSION = '__Host-gp_session';
export const CSRF = '__Host-gp_csrf';

export interface Owner extends SignedIn {
  readonly tenantId: string;
}

export interface SignedIn {
  readonly userId: string;
  readonly email: string;
  /** Value for the Cookie header. */
  readonly cookie: string;
  readonly csrf: string;
}

export interface Harness {
  readonly app: NestExpressApplication;
  readonly clock: FakeClock;
  readonly redis: Redis;
  /** Administrative connection that bypasses row-level security, for assertions. */
  readonly admin: pg.Client;
  readonly database: Database;
  readonly testDatabase: TestDatabase;
  readonly keyPrefix: string;
  /** Connection used by the task queue, for tests that inspect or break it. */
  readonly queueConnection: Redis;
  http(): ReturnType<typeof request>;
  register(email?: string): Promise<{ userId: string; email: string }>;
  signIn(email?: string): Promise<SignedIn>;
  /** A new user who owns a new tenant. */
  newOwner(name?: string): Promise<Owner>;
  /** A new user who belongs to the tenant with the given role. */
  addMember(tenantId: string, role: Role): Promise<SignedIn>;
  /** A request authenticated as `user`, with CSRF token and tenant header. */
  as(user: SignedIn, tenantId?: string): AuthenticatedClient;
  close(): Promise<void>;
}

export interface AuthenticatedClient {
  get(path: string): request.Test;
  post(path: string): request.Test;
  patch(path: string): request.Test;
}

export const uniqueEmail = () => `user-${randomBytes(6).toString('hex')}@example.test`;

/** Extracts `name=value` pairs from Set-Cookie headers. */
export function cookiesFrom(headers: Record<string, unknown>): Record<string, string> {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? (raw as string[]) : [];
  return Object.fromEntries(
    list.map((line) => {
      const [pair = ''] = line.split(';');
      const separator = pair.indexOf('=');
      return [pair.slice(0, separator), pair.slice(separator + 1)];
    }),
  );
}

export async function startHarness(
  overrides: Partial<AuthSettings> = {},
  {
    onLog,
    systemAgentsEnabled = true,
    pipelineImportEnabled = true,
  }: {
    onLog?: (line: string) => void;
    systemAgentsEnabled?: boolean;
    pipelineImportEnabled?: boolean;
  } = {},
): Promise<Harness> {
  const env = testStackEnv();
  const testDatabase = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
  const database = createDatabase({ connectionString: testDatabase.appUrl });
  const admin = new pg.Client({ connectionString: testDatabase.adminUrl });
  await admin.connect();
  await syncAgentDefinitions(database, AGENTS);
  const redis = new Redis(env.TEST_REDIS_URL);
  const clock = createFakeClock(Date.now());
  const keyPrefix = `test:${randomBytes(6).toString('hex')}`;
  const auth: AuthSettings = {
    allowedOrigins: [ORIGIN],
    sessionIdleMs: 30 * 60_000,
    sessionAbsoluteMs: 2 * 3_600_000,
    cookieSecure: true,
    registrationEnabled: true,
    // High per-address limits: tests share one address. Limit tests override them.
    limits: {
      ...DEFAULT_LIMITS,
      loginPerIp: { max: 10_000, windowSeconds: 60 },
      registerPerIp: { max: 10_000, windowSeconds: 60 },
      runStartsPerTenant: { perMinute: 10_000, perDay: 100_000 },
      importsPerTenant: { perMinute: 10_000, perDay: 100_000 },
    },
    redisKeyPrefix: keyPrefix,
    ...overrides,
  };
  const queueConnection = new Redis(env.TEST_REDIS_URL);
  const taskQueue = createTaskQueue({
    connection: queueConnection,
    prefix: keyPrefix,
    logger: createLogger({ service: 'api', env: 'test', version: '0', level: 'silent' }),
  });
  const app = await createApp({
    logger: createLogger({
      service: 'api',
      env: 'test',
      version: '0',
      level: onLog ? 'info' : 'silent',
      ...(onLog ? { destination: { write: onLog } } : {}),
    }),
    healthChecks: [],
    database,
    redis,
    auth,
    clock: clock.now,
    agents: AGENTS,
    taskQueue,
    systemAgentsEnabled,
    pipelineImportEnabled,
  });
  await app.init();

  const http = () => request(app.getHttpServer());

  const register = async (email = uniqueEmail()) => {
    const response = await http()
      .post('/api/v1/auth/register')
      .send({ email, password: PASSWORD })
      .expect(201);
    return { userId: (response.body as { userId: string }).userId, email };
  };

  const as = (user: SignedIn, tenantId?: string): AuthenticatedClient => {
    const prepare = (test: request.Test) => {
      void test.set('Cookie', user.cookie).set('X-CSRF-Token', user.csrf);
      if (tenantId) void test.set('X-Tenant-Id', tenantId);
      return test;
    };
    return {
      get: (path) => prepare(http().get(path)),
      post: (path) => prepare(http().post(path)),
      patch: (path) => prepare(http().patch(path)),
    };
  };

  const harness: Harness = {
    as,
    async newOwner(name = 'Acme Software') {
      const user = await harness.signIn();
      const response = await as(user).post('/api/v1/tenants').send({ name }).expect(201);
      const cookies = cookiesFrom(response.headers);
      const body = response.body as { tenant: { id: string }; csrfToken: string };
      return {
        ...user,
        cookie: `${SESSION}=${cookies[SESSION] ?? ''}`,
        csrf: body.csrfToken,
        tenantId: body.tenant.id,
      };
    },
    async addMember(tenantId, role) {
      const member = await harness.signIn();
      await admin.query(
        'insert into memberships (id, tenant_id, user_id, role) values ($1, $2, $3, $4)',
        [uuidv7(), tenantId, member.userId, role],
      );
      return member;
    },
    app,
    clock,
    redis,
    admin,
    database,
    testDatabase,
    keyPrefix,
    queueConnection,
    http,
    register,
    async signIn(email) {
      const account = email ? { email } : await register();
      const response = await http()
        .post('/api/v1/auth/login')
        .send({ email: account.email, password: PASSWORD })
        .expect(200);
      const cookies = cookiesFrom(response.headers);
      const body = response.body as { user: { id: string }; csrfToken: string };
      return {
        userId: body.user.id,
        email: account.email,
        cookie: `${SESSION}=${cookies[SESSION] ?? ''}; ${CSRF}=${cookies[CSRF] ?? ''}`,
        csrf: body.csrfToken,
      };
    },
    async close() {
      await app.close();
      await taskQueue.close();
      queueConnection.disconnect();
      redis.disconnect();
      await database.close();
      await admin.end();
      await testDatabase.drop();
    },
  };
  return harness;
}
