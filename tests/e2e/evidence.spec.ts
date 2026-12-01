/**
 * Reviewing evidence in the production console (GP-2.21, PRD §5 criterion 19).
 * No model runs in this stack, so the claims an extraction would have stored are
 * added directly; everything else goes through the API and the console.
 */
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const password = 'correct horse battery staple';
// Markup in a message, and in what a model wrote, must reach the screen as text.
const BODY = '😀 <img src=x onerror=alert(1)> We copy bookings by hand. Great idea!';
const PROBLEM = 'We copy bookings by hand.';
const PRAISE = 'Great idea!';

async function register(page: Page): Promise<void> {
  await page.goto('/register');
  await expect(page.getByRole('heading', { level: 1, name: 'Create an account' })).toBeVisible();
  await page.getByLabel('Email').fill(`evidence-${String(Date.now())}@example.test`);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Workspace name').fill('Evidence Journey');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workflow runs' })).toBeVisible();
}

/** Calls the API from the page, as the signed-in browser does. */
async function post<T>(page: Page, path: string, data: object): Promise<T> {
  const result = await page.evaluate(
    async ({ path, data, key }) => {
      const csrf = /(?:__Host-)?gp_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '';
      const response = await fetch(`/api/v1${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': csrf,
          'idempotency-key': key,
        },
        body: JSON.stringify(data),
      });
      return { status: response.status, body: (await response.json()) as unknown };
    },
    { path, data, key: `e2e-${randomUUID()}` },
  );
  expect(result.status, path).toBe(201);
  return result.body as T;
}

/** What the engagement agent's completion would have stored for this message. */
async function addClaims(messageId: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env['E2E_DATABASE_URL'] });
  await client.connect();
  try {
    // The reply's own task, which waits because no model is configured.
    const findTask = async () => {
      const result = await client.query<{ id: string; tenant_id: string }>(
        "select id, tenant_id from tasks where agent_key = 'engagement' and primary_entity_id = $1",
        [messageId],
      );
      return result.rows[0];
    };
    await expect.poll(findTask, { timeout: 45_000 }).toBeTruthy();
    const row = await findTask();
    if (!row) throw new Error('no task');
    const executionId = randomUUID();
    await client.query(
      `insert into agent_executions (id, tenant_id, task_id, attempt, agent_version_id,
         model_config, status, finished_at)
       select $1, $2, $3, 1, id, '{}', 'SUCCEEDED', now()
         from agent_versions where agent_key = 'engagement' limit 1`,
      [executionId, row.tenant_id, row.id],
    );
    for (const [type, quote] of [
      ['CURRENT_WORKFLOW', PROBLEM],
      ['COMPLIMENT', PRAISE],
    ] as const) {
      // Offsets in characters, as the pipeline stores them.
      const start = Array.from(BODY.slice(0, BODY.indexOf(quote))).length;
      await client.query(
        `insert into evidence_claims (id, tenant_id, conversation_id, message_id, type, quote,
           quote_start, quote_end, directness, confidence_percent, explanation, execution_id)
         select $1, tenant_id, conversation_id, id, $2, $3, $4, $5, 'STATED', 80,
           '<script>alert(2)</script> because they say so', $6
           from messages where id = $7`,
        [
          randomUUID(),
          type,
          quote,
          start,
          start + Array.from(quote).length,
          executionId,
          messageId,
        ],
      );
    }
  } finally {
    await client.end();
  }
}

test('an operator reads a conversation and decides about its evidence', async ({ page }) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) problems.push(message.text());
  });
  page.on('dialog', (dialog) => {
    problems.push(`unexpected dialog: ${dialog.message()}`);
    void dialog.dismiss();
  });
  await register(page);

  const prospect = await post<{ id: string; contactId: string }>(page, '/prospects', {
    company: { name: 'Bright Smiles' },
    contact: { fullName: 'Sam Lee', email: `sam-${String(Date.now())}@bright.example` },
  });
  const conversation = await post<{ id: string }>(page, '/conversations', {
    prospectId: prospect.id,
    contactId: prospect.contactId,
    channel: 'EMAIL',
    externalId: randomUUID(),
  });
  const message = await post<{ id: string }>(page, `/conversations/${conversation.id}/messages`, {
    externalId: randomUUID(),
    direction: 'INBOUND',
    body: BODY,
    occurredAt: '2026-03-01T09:00:00.000Z',
  });

  await page
    .getByRole('navigation', { name: 'Console' })
    .getByRole('link', { name: 'Conversations' })
    .click();
  const list = page.getByRole('table', { name: 'Conversations' });
  await expect(list.getByRole('row').nth(1)).toContainText('Bright Smiles');
  await list.getByRole('link', { name: 'Sam Lee' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Conversation with Sam Lee' }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Messages' })).toContainText(BODY);
  await expect(page.getByText('No evidence recorded.', { exact: false })).toBeVisible();

  await addClaims(message.id);

  // Praise is kept apart from evidence.
  const evidence = page.getByRole('region', { name: 'Evidence', exact: true });
  await expect(evidence).toContainText(PROBLEM, { timeout: 30_000 });
  await expect(evidence).not.toContainText(PRAISE);
  await expect(page.getByRole('region', { name: 'Not evidence of demand' })).toContainText(PRAISE);

  const claim = evidence.getByRole('article');
  await expect(claim).toContainText('UNVERIFIED');
  await claim.getByRole('button', { name: 'Show in message' }).click();
  // The emoji before the quote does not shift the highlight.
  await expect(page.locator('mark')).toHaveText(PROBLEM);

  await claim.getByRole('button', { name: 'Confirm' }).click();
  await expect(claim).toContainText('HUMAN CONFIRMED');
  await claim.getByRole('button', { name: 'Reject' }).click();
  const rejected = page.getByRole('region', { name: 'Rejected' });
  await expect(rejected).toContainText(PROBLEM);
  await expect(rejected).toContainText('HUMAN REJECTED');

  // The decision is what the server holds, not only what the page showed.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Rejected' })).toContainText(PROBLEM);
  expect(await page.locator('main img, main script').count()).toBe(0);
  expect(problems).toEqual([]);
});
