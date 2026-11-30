/**
 * Operator journeys through the production console (PRD §5 criteria 1, 2, 10
 * and 14 for diagnostic runs).
 */
import { expect, test, type Page } from '@playwright/test';

const password = 'correct horse battery staple';
const STEP = { timeout: 45_000 };

/** Fails the journey on a script error or anything the security policy blocked. */
function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) problems.push(message.text());
  });
  page.on('dialog', (dialog) => {
    problems.push(`unexpected dialog: ${dialog.message()}`);
    void dialog.dismiss();
  });
  return problems;
}

async function register(page: Page, workspace: string): Promise<string> {
  const email = `console-${String(Date.now())}-${String(Math.random()).slice(2, 8)}@example.test`;
  await page.goto('/runs');
  // Signed-out visitors are sent to sign-in.
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await page.getByRole('link', { name: 'Create an account' }).click();
  // The sign-in form has the same fields: wait until it has been replaced.
  await expect(page.getByRole('heading', { level: 1, name: 'Create an account' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Workspace name').fill(workspace);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workflow runs' })).toBeVisible();
  return email;
}

const openSection = async (page: Page, name: string) => {
  await page.getByRole('navigation', { name: 'Console' }).getByRole('link', { name }).click();
};

test('an operator runs an agent, approves its action and reads what it did', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watchForProblems(page);
  // Markup in a message must reach the screen as text.
  const message = '<img src=x onerror=alert(1)> console check';
  const email = await register(page, 'Console Journey');

  await page.getByLabel('Message').fill(message);
  await page.getByLabel('Follow-up tasks').fill('1');
  await page.getByLabel('Ask for an approval').check();
  await page.getByRole('button', { name: 'Start run' }).click();
  const graph = page.getByRole('list', { name: 'Tasks of this run' });
  await expect(graph.getByText('WAITING APPROVAL')).toBeVisible(STEP);
  const runUrl = page.url();

  await openSection(page, 'Approvals');
  const approval = page.getByRole('region', {
    name: 'diagnostic.simulate_payment requested by system_diagnostic',
  });
  await expect(approval.getByText('"amountMicros": 1000')).toBeVisible();
  await expect(approval.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await approval.getByLabel('Reason for your decision').fill('Checked in the console');
  await approval.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Nothing is waiting for a decision.')).toBeVisible(STEP);

  // The task resumes, and its success creates a follow-up task under it.
  await page.goto(runUrl);
  await expect(graph.locator('li[data-depth="1"]').getByText('SUCCEEDED')).toBeVisible(STEP);
  await expect(graph.locator('li[data-depth="0"] > div').getByText('SUCCEEDED')).toBeVisible();
  await graph.locator('li[data-depth="0"] > div').getByRole('link').click();

  const executions = page.getByRole('table', { name: 'Executions' });
  await expect(executions.getByRole('row')).toHaveCount(3);
  await expect(executions.getByRole('row').nth(1)).toContainText('SUSPENDED');
  await expect(executions.getByRole('row').nth(2)).toContainText('SUCCEEDED');
  await executions.getByRole('link', { name: 'Attempt 1' }).click();

  const summary = page.getByRole('region', { name: 'Summary' });
  for (const term of ['Input tokens', 'Output tokens', 'Cost', 'Models']) {
    await expect(summary.getByText(term, { exact: true })).toBeVisible();
  }
  await expect(summary.getByText(/^\$\d+\.\d{2,6}$/)).toBeVisible();
  const decisions = page.getByRole('table', { name: 'Policy decisions' });
  await expect(decisions.getByText('ALLOW', { exact: true })).toBeVisible();
  await expect(decisions.getByText('REQUIRE APPROVAL')).toBeVisible();
  const calls = page.getByRole('region', { name: 'Tool calls' });
  await expect(calls.getByText('diagnostic.echo', { exact: true })).toBeVisible();
  await expect(calls.getByText('diagnostic.simulate_payment', { exact: true })).toBeVisible();
  const steps = page.getByRole('region', { name: 'Steps' });
  await expect(steps.getByText(/Model turn/).first()).toBeVisible();
  await expect(steps.getByText(/onerror=alert\(1\)/).first()).toBeVisible();
  await expect(page.locator('main img')).toHaveCount(0);

  // A reload keeps the session and the page.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Tool calls' })).toBeVisible();

  await openSection(page, 'Monitoring');
  const health = page.getByRole('table', { name: 'Executions by agent' });
  await expect(health.getByRole('row').filter({ hasText: 'system_diagnostic' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Waiting work' })).toContainText(
    'Events not yet published',
  );

  // Switching the agent off stops new runs; switching it on again restores them.
  await openSection(page, 'Agents');
  const agent = page.getByRole('region', { name: 'System diagnostic' });
  await agent.getByLabel('Enabled for this workspace').uncheck();
  await agent.getByRole('button', { name: 'Save settings' }).click();
  await expect(agent.getByRole('status')).toHaveText('Saved.');
  await expect(agent.getByText('DISABLED')).toBeVisible();
  await openSection(page, 'Runs');
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /disabled/i })).toBeVisible();
  await openSection(page, 'Agents');
  await agent.getByLabel('Enabled for this workspace').check();
  await agent.getByRole('button', { name: 'Save settings' }).click();
  await expect(agent.getByText('ENABLED', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await page.goto(runUrl);
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();

  // Signing in again reaches the same workspace.
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('table', { name: 'Workflow runs' })).toContainText('SUCCEEDED');
  expect(problems).toEqual([]);
});

test('an operator finds a dead-lettered task, retries it and cancels it', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watchForProblems(page);
  await register(page, 'Dead Letter Journey');
  await page.getByLabel('Simulated failure').selectOption('always');
  await page.getByRole('button', { name: 'Start run' }).click();
  const graph = page.getByRole('list', { name: 'Tasks of this run' });
  await expect(graph.getByText('DEAD LETTERED')).toBeVisible(STEP);

  await openSection(page, 'Dead letters');
  const table = page.getByRole('table', { name: 'Dead-lettered tasks' });
  const row = table.getByRole('row').nth(1);
  await expect(row).toContainText('Simulated model provider outage');
  await expect(row).toContainText('3 of 3');
  const taskPath = await row.getByRole('link').getAttribute('href');
  await row.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No dead-lettered tasks.')).toBeVisible(STEP);

  // A retry grants a fresh set of attempts; a fourth one runs.
  await page.goto(taskPath ?? '');
  const executions = page.getByRole('table', { name: 'Executions' });
  await expect(executions.getByRole('link', { name: 'Attempt 4' })).toBeVisible(STEP);
  await page.getByRole('button', { name: 'Cancel task' }).click();
  await expect(page.getByRole('button', { name: 'Cancel task' })).toHaveCount(0, STEP);
  await expect(page.getByRole('main').getByText('CANCELLED').first()).toBeVisible();
  await openSection(page, 'Dead letters');
  await expect(page.getByText('No dead-lettered tasks.')).toBeVisible(STEP);
  expect(problems).toEqual([]);
});

test('a second workspace sees nothing of the first', async ({ browser }) => {
  test.setTimeout(90_000);
  const first = await browser.newPage();
  await register(first, 'First Workspace');
  await first.getByRole('button', { name: 'Start run' }).click();
  await expect(first.getByRole('list', { name: 'Tasks of this run' })).toBeVisible();
  const runUrl = first.url();

  const context = await browser.newContext();
  const second = await context.newPage();
  await register(second, 'Second Workspace');
  await expect(second.getByText('No runs yet.')).toBeVisible();
  await second.goto(runUrl);
  await expect(second.getByRole('alert').filter({ hasText: /not found/i })).toBeVisible();
  await context.close();
  await first.close();
});

test('the console sends a nonce policy and passes the API through', async ({ request }) => {
  const first = await request.get('/login');
  const second = await request.get('/login');
  const nonce = (value: string | undefined) => /'nonce-([^']+)'/.exec(value ?? '')?.[1];
  const policy = first.headers()['content-security-policy'];
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toContain('unsafe-eval');
  expect(nonce(policy)).toBeTruthy();
  expect(nonce(second.headers()['content-security-policy'])).not.toBe(nonce(policy));
  expect(await first.text()).toContain(`nonce="${nonce(policy) ?? ''}"`);

  const anonymous = await request.get('/api/v1/auth/me');
  expect(anonymous.status()).toBe(401);
  expect(await anonymous.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
  // Another origin cannot sign a visitor in through the console.
  const foreign = await request.post('/api/v1/auth/login', {
    headers: { origin: 'https://attacker.example' },
    data: { email: 'a@example.test', password },
  });
  expect(foreign.status()).toBe(403);
});
