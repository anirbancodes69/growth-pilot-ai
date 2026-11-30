/**
 * Drives the chaos scenarios through the production API. `scripts/chaos-test.sh`
 * runs one phase, breaks a container, and runs the next; what a later phase
 * needs is printed as one line of JSON and passed back.
 *
 * Runs with plain Node (type stripping), so it has no dependencies.
 */
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const api = `${process.env['API_URL'] ?? 'http://api-e2e:3001'}/api/v1`;

interface Session {
  cookie: string;
  csrf: string;
}
interface State {
  session: Session;
  runId: string;
  /** Stored steps per execution, to compare after a restart. */
  steps?: Record<string, number>;
}
interface Task {
  id: string;
  status: string;
  parentTaskId: string | null;
  output: { echoed: string[] } | null;
}
interface Run {
  id: string;
  status: string;
  tasks: Task[];
}
interface TaskDetail extends Task {
  executions: { id: string; attempt: number; status: string }[];
}
interface Execution {
  toolCalls: { tool: string; status: string; requestedHere: boolean; input: { text?: string } }[];
}

const SCENARIOS = {
  /** The worker is killed while the second of three calls is running. */
  'worker-kill': { message: 'chaos worker kill', steps: 3, delayMs: 5_000, followUps: 1 },
  /** Redis is wiped while the task waits in its queue. */
  'redis-flush': { message: 'chaos redis flush', steps: 2, followUps: 1 },
  /** Redis restarts, losing its data, while the task runs. */
  'redis-restart': { message: 'chaos redis restart', steps: 2, delayMs: 4_000, followUps: 1 },
} as const;
type Scenario = keyof typeof SCENARIOS;

const log = (message: string) => process.stderr.write(`   ${message}\n`);

const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ');

async function send(
  path: string,
  options: { session?: Session; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ body: unknown; response: Response }> {
  const { session, body } = options;
  const response = await fetch(`${api}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(session ? { cookie: session.cookie, 'x-csrf-token': session.csrf } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...options.headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  assert.ok(response.ok, `${path} answered ${String(response.status)}: ${text}`);
  return { body: text ? (JSON.parse(text) as unknown) : undefined, response };
}

/** Polls until the check returns a value. Errors count as "not yet": things are restarting. */
async function until<T>(what: string, check: () => Promise<T | undefined>, ms = 120_000) {
  const deadline = Date.now() + ms;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value !== undefined) return value;
    } catch (error) {
      last = error;
    }
    await sleep(500);
  }
  const reason = last instanceof Error ? `: ${last.message}` : '';
  throw new Error(`timed out waiting for ${what}${reason}`);
}

const csrfOf = (body: unknown) => (body as { csrfToken: string }).csrfToken;

async function newWorkspace(): Promise<Session> {
  const credentials = {
    email: `chaos-${String(Date.now())}-${String(Math.random()).slice(2, 8)}@example.test`,
    password: 'correct horse battery staple',
  };
  await send('/auth/register', { body: credentials });
  const login = await send('/auth/login', { body: credentials });
  const first = { cookie: cookiesOf(login.response), csrf: csrfOf(login.body) };
  const tenant = await send('/tenants', { session: first, body: { name: 'Chaos' } });
  return { cookie: cookiesOf(tenant.response), csrf: csrfOf(tenant.body) };
}

const read = async (session: Session, path: string) => (await send(path, { session })).body;
const getRun = async ({ session, runId }: State) =>
  (await read(session, `/workflow-runs/${runId}`)) as Run;
const getTask = async (session: Session, id: string) =>
  (await read(session, `/tasks/${id}`)) as TaskDetail;
const getExecution = async (session: Session, id: string) =>
  (await read(session, `/executions/${id}`)) as Execution;
const countSteps = async (session: Session, id: string) =>
  ((await read(session, `/executions/${id}/steps`)) as { data: unknown[] }).data.length;

async function start(scenario: Scenario): Promise<State> {
  const session = await newWorkspace();
  const created = (
    await send('/workflow-runs', {
      session,
      headers: { 'idempotency-key': `chaos-${scenario}-${String(Date.now())}` },
      body: { kind: 'diagnostic_run', input: SCENARIOS[scenario], budgetMicros: '1000000' },
    })
  ).body as Run;
  const state = { session, runId: created.id };
  const taskId = created.tasks[0]?.id ?? '';

  if (scenario === 'redis-flush') return state;
  // Strike once the first call is recorded and the task is still running.
  await until('the first checkpoint', async () => {
    const task = await getTask(session, taskId);
    const execution = task.executions[0];
    if (task.status !== 'RUNNING' || !execution) return undefined;
    const body = await getExecution(session, execution.id);
    return body.toolCalls.some((call) => call.status === 'SUCCEEDED') ? true : undefined;
  });
  log('the task is running and its first call is recorded');
  return state;
}

/** The run finishes with its follow-up, and nothing was done twice. */
async function check(scenario: Scenario, state: State): Promise<State> {
  const run = await until('the run and its follow-up to succeed', async () => {
    const current = await getRun(state);
    return current.status === 'SUCCEEDED' && current.tasks.length === 2 ? current : undefined;
  });
  const { message, steps } = SCENARIOS[scenario];
  const first = run.tasks.find((task) => task.parentTaskId === null);
  const followUp = run.tasks.find((task) => task.parentTaskId === first?.id);
  assert.ok(first && followUp, 'a task and the follow-up it caused');
  assert.deepEqual(
    first.output?.echoed,
    Array.from({ length: steps }, (_, index) => `${message} (${String(index + 1)})`),
  );
  assert.deepEqual(followUp.output?.echoed, [`${message} (1)`]);

  const recorded: Record<string, number> = {};
  for (const task of run.tasks) {
    const detail = await getTask(state.session, task.id);
    const statuses = detail.executions.map((execution) => execution.status);
    log(`task ${task.id.slice(-8)} attempts: ${statuses.join(', ')}`);
    assert.equal(statuses.at(-1), 'SUCCEEDED');
    if (scenario === 'redis-flush') assert.equal(statuses.length, 1, 'executed once');
    if (scenario === 'worker-kill' && task.id === first.id) {
      assert.deepEqual(statuses, ['ABANDONED', 'SUCCEEDED']);
    }

    const echoed: string[] = [];
    for (const { id } of detail.executions) {
      const body = await getExecution(state.session, id);
      for (const call of body.toolCalls) {
        if (call.tool !== 'diagnostic.echo' || !call.requestedHere) continue;
        assert.equal(call.status, 'SUCCEEDED');
        echoed.push(call.input.text ?? '');
      }
      recorded[id] = await countSteps(state.session, id);
    }
    assert.equal(echoed.length, new Set(echoed).size, `a call was repeated: ${echoed.join()}`);
    assert.equal(echoed.length, task.id === first.id ? steps : 1);
  }
  return { ...state, steps: recorded };
}

/** After every application container restarted: the same session sees the same history. */
async function persisted(state: State): Promise<void> {
  const run = await until('the API to answer again', async () => getRun(state));
  assert.equal(run.status, 'SUCCEEDED');
  assert.ok(Object.keys(state.steps ?? {}).length > 0);
  for (const [id, count] of Object.entries(state.steps ?? {})) {
    assert.equal(await countSteps(state.session, id), count);
  }
  log('runs, executions and steps are unchanged');
}

const isScenario = (value: string | undefined): value is Scenario =>
  value !== undefined && Object.hasOwn(SCENARIOS, value);

const [phase, argument, previous] = process.argv.slice(2);
const parse = (json: string | undefined) => JSON.parse(json ?? '') as State;

if (phase === 'start' && isScenario(argument)) {
  process.stdout.write(`${JSON.stringify(await start(argument))}\n`);
} else if (phase === 'check' && isScenario(argument)) {
  process.stdout.write(`${JSON.stringify(await check(argument, parse(previous)))}\n`);
} else if (phase === 'persisted') {
  await persisted(parse(argument));
} else {
  throw new Error('usage: driver.ts start|check <scenario> [state] | persisted <state>');
}
