import { expect, test } from '@playwright/test';

/** Sign-in against the production API image (PRD §5 criterion 1). */
const api = process.env['E2E_API_URL'] ?? 'http://api-e2e:3001';

test('register, sign in, create a tenant and sign out', async ({ request }) => {
  const email = `e2e-${String(Date.now())}@example.test`;
  const password = 'correct horse battery staple';

  const registered = await request.post(`${api}/api/v1/auth/register`, {
    data: { email, password },
  });
  expect(registered.status()).toBe(201);

  const signedIn = await request.post(`${api}/api/v1/auth/login`, { data: { email, password } });
  expect(signedIn.status()).toBe(200);
  const setCookies = signedIn
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value);
  expect(setCookies[0]).toMatch(/^__Host-gp_session=.*HttpOnly.*Secure.*SameSite=Lax/);
  expect(setCookies[0]).not.toContain('Domain=');
  let { csrfToken } = (await signedIn.json()) as { csrfToken: string };

  // The cookies are Secure and this test network is plain HTTP, so send them explicitly.
  const cookieHeader = (lines: string[]) => lines.map((line) => line.split(';')[0]).join('; ');
  let cookie = cookieHeader(setCookies);

  const me = await request.get(`${api}/api/v1/auth/me`, { headers: { cookie } });
  expect(me.status()).toBe(200);
  expect(await me.json()).toMatchObject({ user: { email } });

  const created = await request.post(`${api}/api/v1/tenants`, {
    headers: { cookie, 'x-csrf-token': csrfToken },
    data: { name: 'End To End Ltd' },
  });
  expect(created.status()).toBe(201);
  // Creating a tenant rotates the session.
  cookie = cookieHeader(
    created
      .headersArray()
      .filter((header) => header.name.toLowerCase() === 'set-cookie')
      .map((header) => header.value),
  );
  ({ csrfToken } = (await created.json()) as { csrfToken: string });
  const current = await request.get(`${api}/api/v1/tenants/current`, { headers: { cookie } });
  expect(await current.json()).toMatchObject({ name: 'End To End Ltd', role: 'OWNER' });

  const signedOut = await request.post(`${api}/api/v1/auth/logout`, {
    headers: { cookie, 'x-csrf-token': csrfToken },
  });
  expect(signedOut.status()).toBe(204);
  expect((await request.get(`${api}/api/v1/auth/me`, { headers: { cookie } })).status()).toBe(401);
});
