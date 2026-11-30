import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  cookiesFrom,
  CSRF,
  ORIGIN,
  PASSWORD,
  SESSION,
  startHarness,
  uniqueEmail,
  type Harness,
} from '../testing/harness.js';
import { hashSessionToken } from './tokens.js';

let harness: Harness;

beforeAll(async () => {
  harness = await startHarness();
});

afterAll(async () => {
  await harness.close();
});

const REGISTER = '/api/v1/auth/register';
const LOGIN = '/api/v1/auth/login';
const LOGOUT = '/api/v1/auth/logout';
const ME = '/api/v1/auth/me';

const auditActions = async (actorId: string) => {
  const result = await harness.admin.query<{ action: string }>(
    'select action from audit_logs where actor_id = $1 order by occurred_at, id',
    [actorId],
  );
  return result.rows.map((row) => row.action);
};

describe('registration', () => {
  it('creates a user without signing them in, and stores only a hash', async () => {
    const email = uniqueEmail();
    const response = await harness
      .http()
      .post(REGISTER)
      .send({ email: `  ${email.toUpperCase()} `, password: PASSWORD })
      .expect(201);
    expect(response.body).toEqual({ userId: expect.any(String) as string, email });
    expect(response.headers['set-cookie']).toBeUndefined();

    const stored = await harness.admin.query<{ password_hash: string }>(
      'select password_hash from users where email = $1',
      [email],
    );
    expect(stored.rows[0]?.password_hash).toMatch(/^\$argon2id\$/);
    expect(stored.rows[0]?.password_hash).not.toContain(PASSWORD);
  });

  it('refuses a duplicate email in any letter case without saying why', async () => {
    const { email } = await harness.register();
    const response = await harness
      .http()
      .post(REGISTER)
      .send({ email: email.toUpperCase(), password: PASSWORD })
      .expect(409);
    expect(response.body).toMatchObject({
      code: 'CONFLICT',
      detail: 'Unable to register with these details',
    });
  });

  it.each([
    ['a short password', { email: 'a@example.test', password: 'short' }, 'password'],
    ['a huge password', { email: 'a@example.test', password: 'x'.repeat(129) }, 'password'],
    ['an invalid email', { email: 'nope', password: PASSWORD }, 'email'],
    ['an unknown field', { email: 'a@example.test', password: PASSWORD, role: 'OWNER' }, ''],
  ])('rejects %s with problem details', async (_label, body, path) => {
    const response = await harness.http().post(REGISTER).send(body).expect(422);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.body).toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
      instance: REGISTER,
      errors: [{ path }],
    });
    expect(response.text).not.toContain(body.password);
  });

  it('can be disabled', async () => {
    const closed = await startHarness({ registrationEnabled: false });
    try {
      await closed
        .http()
        .post(REGISTER)
        .send({ email: uniqueEmail(), password: PASSWORD })
        .expect(403);
    } finally {
      await closed.close();
    }
  });
});

describe('sign-in', () => {
  it('issues hardened cookies and describes the session', async () => {
    const { email, userId } = await harness.register();
    const response = await harness
      .http()
      .post(LOGIN)
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD })
      .expect(200);

    expect(response.body).toEqual({
      user: { id: userId, email },
      memberships: [],
      activeTenantId: null,
      csrfToken: cookiesFrom(response.headers)[CSRF],
    });
    const [session, csrf] = response.headers['set-cookie'] as unknown as string[];
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Expires=']) {
      expect(session).toContain(attribute);
    }
    expect(csrf).toContain('Secure');
    expect(csrf).not.toContain('HttpOnly');

    const token = cookiesFrom(response.headers)[SESSION] ?? '';
    expect(token.length).toBeGreaterThanOrEqual(43);
    const stored = await harness.admin.query('select token_hash from sessions where user_id = $1', [
      userId,
    ]);
    expect(stored.rows).toEqual([{ token_hash: hashSessionToken(token) }]);
    expect(response.text).not.toContain(token);
    expect(await auditActions(userId)).toEqual(['auth.user_registered', 'auth.login_succeeded']);
  });

  it('reads the session only from the host-bound cookie name', async () => {
    const user = await harness.signIn();
    const token = new RegExp(`${SESSION}=([^;]+)`).exec(user.cookie)?.[1] ?? '';
    expect(token).not.toBe('');
    await harness.http().get(ME).set('Cookie', `${SESSION}=${token}`).expect(200);
    // A sibling subdomain can set this name; it cannot set the prefixed one.
    await harness.http().get(ME).set('Cookie', `gp_session=${token}`).expect(401);
  });

  it('answers a wrong password and an unknown account identically', async () => {
    const { email, userId } = await harness.register();
    const wrong = await harness
      .http()
      .post(LOGIN)
      .send({ email, password: 'wrong password!!' })
      .expect(401);
    const unknown = await harness
      .http()
      .post(LOGIN)
      .send({ email: uniqueEmail(), password: PASSWORD })
      .expect(401);
    const strip = (body: object) => ({ ...body, traceId: undefined });
    expect(strip(wrong.body as object)).toEqual(strip(unknown.body as object));
    expect(wrong.headers['set-cookie']).toBeUndefined();
    expect(await auditActions(userId)).toContain('auth.login_failed');
  });

  it('rejects a disabled user, including their existing session', async () => {
    const signedIn = await harness.signIn();
    await harness.admin.query("update users set status = 'DISABLED' where id = $1", [
      signedIn.userId,
    ]);
    await harness.http().get(ME).set('Cookie', signedIn.cookie).expect(401);
    await harness
      .http()
      .post(LOGIN)
      .send({ email: signedIn.email, password: PASSWORD })
      .expect(401);
  });

  it('replaces the previous session when signing in again', async () => {
    const first = await harness.signIn();
    const again = await harness
      .http()
      .post(LOGIN)
      .set('Cookie', first.cookie)
      .send({ email: first.email, password: PASSWORD })
      .expect(200);
    await harness.http().get(ME).set('Cookie', first.cookie).expect(401);
    await harness
      .http()
      .get(ME)
      .set('Cookie', `${SESSION}=${cookiesFrom(again.headers)[SESSION] ?? ''}`)
      .expect(200);
  });

  it('upgrades a hash made with weaker parameters', async () => {
    const { email } = await harness.register();
    const { hashPassword } = await import('./password.js');
    const weak = await hashPassword(PASSWORD, { memory: 8_192, passes: 1, parallelism: 1 });
    await harness.admin.query('update users set password_hash = $1 where email = $2', [
      weak,
      email,
    ]);
    await harness.signIn(email);
    const stored = await harness.admin.query<{ password_hash: string }>(
      'select password_hash from users where email = $1',
      [email],
    );
    expect(stored.rows[0]?.password_hash).toContain('m=19456,t=2');
  });
});

describe('sessions', () => {
  it.each([
    ['no cookie', ''],
    ['a made-up token', `${SESSION}=not-a-real-token`],
  ])('requires a valid session (%s)', async (_label, cookie) => {
    const response = await harness.http().get(ME).set('Cookie', cookie).expect(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('stays alive while used and expires when idle', async () => {
    const { cookie } = await harness.signIn();
    for (let step = 0; step < 3; step += 1) {
      harness.clock.advance(20 * 60_000);
      await harness.http().get(ME).set('Cookie', cookie).expect(200);
    }
    harness.clock.advance(31 * 60_000);
    await harness.http().get(ME).set('Cookie', cookie).expect(401);
  });

  it('expires absolutely even with continuous activity', async () => {
    const { cookie } = await harness.signIn();
    for (let step = 0; step < 5; step += 1) {
      harness.clock.advance(23 * 60_000);
      await harness.http().get(ME).set('Cookie', cookie).expect(200);
    }
    harness.clock.advance(6 * 60_000); // 121 minutes since sign-in
    await harness.http().get(ME).set('Cookie', cookie).expect(401);
  });

  it('rejects a revoked session', async () => {
    const { cookie, userId } = await harness.signIn();
    await harness.admin.query('update sessions set revoked_at = now() where user_id = $1', [
      userId,
    ]);
    await harness.http().get(ME).set('Cookie', cookie).expect(401);
  });

  it('is revoked and cleared by sign-out', async () => {
    const { cookie, csrf, userId } = await harness.signIn();
    const response = await harness
      .http()
      .post(LOGOUT)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .set('Origin', ORIGIN)
      .expect(204);
    expect(cookiesFrom(response.headers)).toEqual({ [SESSION]: '', [CSRF]: '' });
    await harness.http().get(ME).set('Cookie', cookie).expect(401);
    expect(await auditActions(userId)).toContain('auth.logout');
  });
});

describe('cross-site request protection', () => {
  it('requires the CSRF token of this session', async () => {
    const mine = await harness.signIn();
    const other = await harness.signIn();
    const logout = () => harness.http().post(LOGOUT).set('Cookie', mine.cookie);

    await logout().expect(403);
    await logout().set('X-CSRF-Token', 'forged').expect(403);
    await logout().set('X-CSRF-Token', other.csrf).expect(403);
    // A planted cookie does not help: the token must match the session.
    await harness
      .http()
      .post(LOGOUT)
      .set('Cookie', `${mine.cookie.split(';')[0] ?? ''}; ${CSRF}=planted`)
      .set('X-CSRF-Token', 'planted')
      .expect(403);
    await harness.http().get(ME).set('Cookie', mine.cookie).expect(200);
  });

  it('refuses other origins even with a valid token', async () => {
    const { cookie, csrf } = await harness.signIn();
    for (const origin of ['https://evil.example', 'null']) {
      await harness
        .http()
        .post(LOGOUT)
        .set('Cookie', cookie)
        .set('X-CSRF-Token', csrf)
        .set('Origin', origin)
        .expect(403);
    }
    await harness
      .http()
      .post(LOGIN)
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ email: 'a@example.test', password: PASSWORD })
      .expect(403);
  });

  it.each(['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data'])(
    'refuses %s bodies, which HTML forms can send cross-site',
    async (type) => {
      const response = await harness
        .http()
        .post(LOGIN)
        .set('Content-Type', type)
        .send('email=a%40example.test&password=whatever')
        .expect(422);
      expect(response.body).toMatchObject({ detail: 'Request body must be application/json' });
    },
  );
});

describe('errors', () => {
  it('reports malformed JSON as a client error without echoing it', async () => {
    const response = await harness
      .http()
      .post(LOGIN)
      .set('Content-Type', 'application/json')
      .send('{"password": "hunter2-secret"')
      .expect(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(response.text).not.toContain('hunter2-secret');
  });

  it('refuses oversized bodies', async () => {
    await harness
      .http()
      .post(LOGIN)
      .send({ email: 'a@example.test', password: 'x'.repeat(200_000) })
      .expect(413);
  });

  it('answers unknown routes with problem details and a trace ID', async () => {
    const response = await harness.http().get('/api/v1/nothing?token=abc').expect(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND', instance: '/api/v1/nothing' });
    expect((response.body as { traceId: string }).traceId).toBe(response.headers['x-request-id']);
  });
});
