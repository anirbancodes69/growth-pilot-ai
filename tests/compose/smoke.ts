/**
 * Checks the production stack from its front door. `scripts/prod-smoke.sh` runs
 * this beside the proxy, trusting the proxy's local certificate authority.
 *
 * Runs with plain Node (type stripping), so it has no dependencies.
 */
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = 'https://localhost:8443';
const password = 'correct horse battery staple';

const passed = (what: string) => process.stdout.write(`   ok  ${what}\n`);
const call = (path: string, init: RequestInit = {}, base = origin) =>
  fetch(`${base}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(10_000), ...init });

const home = await call('/');
assert.equal(home.status, 200);
assert.equal(home.headers.get('strict-transport-security'), 'max-age=300');
assert.equal(home.headers.get('server'), null);
assert.match(home.headers.get('content-security-policy') ?? '', /'nonce-/);
assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
passed('the console is served over trusted TLS with HSTS and a script policy');

const plain = await call('/runs?x=1', {}, 'http://localhost:8080');
assert.equal(plain.status, 301);
assert.equal(plain.headers.get('location'), `${origin}/runs?x=1`);
passed('plain HTTP is redirected to HTTPS');

assert.equal((await call('/api/v1/auth/me')).status, 401);
assert.equal((await call('/health/ready')).status, 404);
passed('the API answers under /api/v1 and its health routes are not exposed');

const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { origin, 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

const foreign = await call(
  '/api/v1/auth/login',
  json({ email: 'a@example.test', password }, { origin: 'https://attacker.example' }),
);
assert.equal(foreign.status, 403);
const large = await call('/api/v1/auth/login', json({ email: 'a'.repeat(200_000), password }));
assert.equal(large.status, 413);
passed('foreign origins and oversized bodies are refused');

const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ');
const csrfOf = async (response: Response) =>
  ((await response.json()) as { csrfToken: string }).csrfToken;

const email = `smoke-${String(Date.now())}@example.test`;
assert.equal((await call('/api/v1/auth/register', json({ email, password }))).status, 201);
const login = await call('/api/v1/auth/login', json({ email, password }));
assert.equal(login.status, 200);
const [session = ''] = login.headers.getSetCookie();
assert.match(session, /^__Host-gp_session=.+; Path=\/;.*HttpOnly; Secure; SameSite=Lax/);
passed('sign-in sets a host-bound, secure session cookie');

const tenant = await call(
  '/api/v1/tenants',
  json({ name: 'Smoke' }, { cookie: cookiesOf(login), 'x-csrf-token': await csrfOf(login) }),
);
assert.equal(tenant.status, 201);
const signedIn = {
  cookie: cookiesOf(tenant),
  'x-csrf-token': ((await tenant.json()) as { csrfToken: string }).csrfToken,
};

// Through the proxy, API, database, Redis, runtime and scheduler.
const created = await call(
  '/api/v1/workflow-runs',
  json(
    {
      kind: 'diagnostic_run',
      input: { message: 'smoke', followUps: 1 },
      budgetMicros: '1000000',
    },
    { ...signedIn, 'idempotency-key': `smoke-${String(Date.now())}` },
  ),
);
assert.equal(created.status, 201);
const { id } = (await created.json()) as { id: string };
let state = '';
for (let attempt = 0; attempt < 60 && state !== 'SUCCEEDED 2'; attempt += 1) {
  await sleep(500);
  const run = await call(`/api/v1/workflow-runs/${id}`, { headers: signedIn });
  const body = (await run.json()) as { status: string; tasks: unknown[] };
  state = `${body.status} ${String(body.tasks.length)}`;
}
assert.equal(state, 'SUCCEEDED 2');
passed('a diagnostic run and the follow-up it publishes succeed');

// Last, because it uses up this address's sign-in allowance (30 in 15 minutes).
const statuses: number[] = [];
for (let attempt = 0; attempt < 31; attempt += 1) {
  const response = await call(
    '/api/v1/auth/login',
    json(
      { email: `nobody-${String(attempt)}@example.test`, password },
      { 'x-forwarded-for': `203.0.113.${String(attempt)}` },
    ),
  );
  statuses.push(response.status);
}
assert.equal(statuses.at(-1), 429, `a forged client address escaped the limit: ${statuses.join()}`);
passed('a forged X-Forwarded-For does not escape the sign-in limit');
