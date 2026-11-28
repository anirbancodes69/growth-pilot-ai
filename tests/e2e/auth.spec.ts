import { expect, test } from '@playwright/test';

/** Sign-in against the production API image (PRD §5 criterion 1). */
const api = process.env['E2E_API_URL'] ?? 'http://api-e2e:3001';

test('register, sign in, read the session and sign out', async ({ request }) => {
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
  expect(setCookies[0]).toMatch(/^gp_session=.*HttpOnly.*Secure.*SameSite=Lax/);
  const { csrfToken } = (await signedIn.json()) as { csrfToken: string };

  // The cookies are Secure and this test network is plain HTTP, so send them explicitly.
  const cookie = setCookies.map((line) => line.split(';')[0]).join('; ');

  const me = await request.get(`${api}/api/v1/auth/me`, { headers: { cookie } });
  expect(me.status()).toBe(200);
  expect(await me.json()).toMatchObject({ user: { email } });

  const signedOut = await request.post(`${api}/api/v1/auth/logout`, {
    headers: { cookie, 'x-csrf-token': csrfToken },
  });
  expect(signedOut.status()).toBe(204);
  expect((await request.get(`${api}/api/v1/auth/me`, { headers: { cookie } })).status()).toBe(401);
});
