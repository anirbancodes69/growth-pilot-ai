/** A workflow run through the production API and agent-runtime images. */
import { expect, test } from '@playwright/test';

const api = process.env['E2E_API_URL'] ?? 'http://api-e2e:3001';

test('an agent runs a workflow end to end', async ({ request }) => {
  const email = `agent-${String(Date.now())}@example.test`;
  const password = 'correct horse battery staple';
  await request.post(`${api}/api/v1/auth/register`, { data: { email, password } });
  const signedIn = await request.post(`${api}/api/v1/auth/login`, { data: { email, password } });

  // Secure cookies over the plain-HTTP test network are sent explicitly.
  const cookiesOf = (headers: { name: string; value: string }[]) =>
    headers
      .filter((header) => header.name.toLowerCase() === 'set-cookie')
      .map((header) => header.value.split(';')[0])
      .join('; ');
  const first = (await signedIn.json()) as { csrfToken: string };
  const created = await request.post(`${api}/api/v1/tenants`, {
    headers: { cookie: cookiesOf(signedIn.headersArray()), 'x-csrf-token': first.csrfToken },
    data: { name: 'Agent End To End' },
  });
  const { csrfToken } = (await created.json()) as { csrfToken: string };
  const headers = {
    cookie: cookiesOf(created.headersArray()),
    'x-csrf-token': csrfToken,
  };

  const run = await request.post(`${api}/api/v1/workflow-runs`, {
    headers: { ...headers, 'idempotency-key': `e2e-${String(Date.now())}` },
    data: {
      kind: 'diagnostic_run',
      input: { message: 'end to end', steps: 2 },
      budgetMicros: '1000000',
    },
  });
  expect(run.status()).toBe(201);
  const { id, tasks } = (await run.json()) as { id: string; tasks: { id: string }[] };

  await expect
    .poll(
      async () => {
        const response = await request.get(`${api}/api/v1/workflow-runs/${id}`, { headers });
        return ((await response.json()) as { status: string }).status;
      },
      { timeout: 30_000 },
    )
    .toBe('SUCCEEDED');

  const task = await request.get(`${api}/api/v1/tasks/${tasks[0]?.id ?? ''}`, { headers });
  expect(await task.json()).toMatchObject({
    status: 'SUCCEEDED',
    output: { echoed: ['end to end (1)', 'end to end (2)'], completed: true },
    executions: [{ attempt: 1, status: 'SUCCEEDED' }],
  });
});
