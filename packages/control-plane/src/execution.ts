// The persistent side of running a task (docs/AGENT_LIFECYCLE.md §3). Every
// write is fenced by the lease, and all lease timing uses the database clock.
import type { AgentDefinition, Turn } from '@growthpilot/agent-sdk';
import { schema, withTenant, type Database, type TenantTransaction } from '@growthpilot/db';
import {
  AppError,
  BudgetExhaustedError,
  InternalError,
  RateLimitedError,
  uuidv7,
} from '@growthpilot/shared';
import { and, asc, desc, eq, gt, ne, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';

import { afterApprovals, NOT_APPROVED, refuseWaitingCalls } from './approvals.js';
import type { Completion } from './completion.js';
import { appendEvent } from './events.js';
import { assertLease, type Lease } from './lease.js';
import { refreshRunStatus } from './run-status.js';
import { withSpan } from './tracing.js';

const {
  tenants,
  tenantAgentConfigs,
  workflowRuns,
  tasks,
  agentExecutions,
  executionSteps,
  agentVersions,
} = schema;

const MAX_BACKOFF_MS = 60 * 60_000;
const BUSY_DELAY_MS = 1_000;
const PAUSED_DELAY_MS = 30_000;

export interface ClaimedTask {
  readonly tenantId: string;
  readonly taskId: string;
  readonly executionId: string;
  readonly workflowRunId: string | null;
  readonly attempt: number;
  readonly input: unknown;
  readonly rootTaskId: string;
  /** W3C trace context of whatever created the task. */
  readonly traceContext: string | null;
  readonly lease: Lease;
}

export type ClaimResult =
  | { readonly kind: 'claimed'; readonly task: ClaimedTask }
  /** Not available yet; offer it again after the delay. */
  | { readonly kind: 'later'; readonly delayMs: number }
  /** Nothing to do: finished, cancelled, unknown or owned by another tenant. */
  | { readonly kind: 'skip'; readonly reason: string };

export interface ErrorRecord {
  readonly name: string;
  readonly message: string;
  readonly retryable: boolean;
}

/** Only platform errors describe themselves; anything else could carry internal data. */
export function errorRecord(error: unknown): ErrorRecord {
  return error instanceof AppError
    ? { name: error.name, message: error.message.slice(0, 1_000), retryable: error.retryable }
    : { name: 'Error', message: 'Unexpected error', retryable: false };
}

/** `base × 2^(attempt-1)` with jitter, capped, and never sooner than a provider asked. */
export function backoffMs(
  attempt: number,
  baseDelayMs: number,
  error: unknown,
  random: () => number = Math.random,
): number {
  const exponential = Math.min(baseDelayMs * 2 ** Math.min(attempt - 1, 20), MAX_BACKOFF_MS);
  const jittered = Math.round(exponential * (0.5 + random() / 2));
  const asked = error instanceof RateLimitedError ? (error.retryAfterMs ?? 0) : 0;
  return Math.max(jittered, Math.min(asked, MAX_BACKOFF_MS));
}

const leased = (leaseMs: number) => sql`now() + ${leaseMs} * interval '1 millisecond'`;
const released = { leaseOwner: null, leaseExpiresAt: null } as const;

export interface ClaimRequest {
  readonly tenantId: string;
  readonly taskId: string;
  readonly agent: AgentDefinition;
  readonly workerId: string;
  readonly leaseMs: number;
}

type TaskRow = typeof tasks.$inferSelect;

/** Ends a task that will not be attempted (again). */
async function stopTask(
  tx: TenantTransaction,
  task: TaskRow,
  status: 'CANCELLED' | 'FAILED' | 'DEAD_LETTERED',
  error: ErrorRecord | null,
): Promise<void> {
  await tx
    .update(tasks)
    .set({ status, lastError: error, nextAttemptAt: null, ...released, updatedAt: new Date() })
    .where(eq(tasks.id, task.id));
  await refreshRunStatus(tx, task.workflowRunId);
}

/**
 * Closes the execution of a worker that stopped renewing its lease. The caller
 * holds the task's row lock and has seen that the lease expired. A `RESUMABLE`
 * task is still RUNNING: claim it or queue it in the same transaction.
 */
export async function abandonExpired(
  tx: TenantTransaction,
  task: TaskRow,
): Promise<'RESUMABLE' | 'CANCELLED' | 'DEAD_LETTERED'> {
  await tx
    .update(agentExecutions)
    .set({
      status: 'ABANDONED',
      finishedAt: new Date(),
      error: { name: 'LeaseExpired', message: 'The worker stopped responding', retryable: true },
    })
    .where(and(eq(agentExecutions.taskId, task.id), eq(agentExecutions.status, 'RUNNING')));
  if (task.cancelRequestedAt) {
    await stopTask(tx, task, 'CANCELLED', null);
    return 'CANCELLED';
  }
  if (task.attemptCount >= task.maxAttempts) {
    await stopTask(tx, task, 'DEAD_LETTERED', {
      name: 'LeaseExpired',
      message: 'Every attempt was interrupted before it finished',
      retryable: false,
    });
    return 'DEAD_LETTERED';
  }
  return 'RESUMABLE';
}

/** Takes ownership of a task, or says why not. Only one caller can succeed. */
export function claimTask(database: Database, request: ClaimRequest): Promise<ClaimResult> {
  const { tenantId, taskId, agent, workerId, leaseMs } = request;
  return withTenant(database.db, tenantId, async (tx): Promise<ClaimResult> => {
    // Serialises claims of one agent for one tenant, so the concurrency limit is exact.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`claim:${tenantId}:${agent.key}`}))`,
    );
    const [row] = await tx
      .select({
        task: tasks,
        leaseRemainingMs: sql<number>`coalesce(extract(epoch from (${tasks.leaseExpiresAt} - now())) * 1000, 0)::int`,
        retryInMs: sql<number>`coalesce(extract(epoch from (${tasks.nextAttemptAt} - now())) * 1000, 0)::int`,
      })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .for('update');
    if (!row) return { kind: 'skip', reason: 'task not found' };
    const { task } = row;
    if (task.agentKey !== agent.key) return { kind: 'skip', reason: 'task is for another agent' };

    if (task.status === 'RUNNING') {
      if (row.leaseRemainingMs > 0) return { kind: 'later', delayMs: row.leaseRemainingMs + 50 };
    } else if (task.status === 'RETRY_SCHEDULED') {
      if (row.retryInMs > 0) return { kind: 'later', delayMs: row.retryInMs + 50 };
    } else if (task.status !== 'QUEUED') {
      return { kind: 'skip', reason: `task is ${task.status}` };
    }

    const finish = async (
      status: 'CANCELLED' | 'FAILED',
      error: ErrorRecord | null,
    ): Promise<ClaimResult> => {
      await stopTask(tx, task, status, error);
      return { kind: 'skip', reason: error?.message ?? status };
    };
    const reason = (name: string, message: string): ErrorRecord => ({
      name,
      message,
      retryable: false,
    });

    if (task.status === 'RUNNING') {
      const abandoned = await abandonExpired(tx, task);
      if (abandoned !== 'RESUMABLE') return { kind: 'skip', reason: abandoned };
    }
    if (task.cancelRequestedAt) return finish('CANCELLED', null);

    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
    const [config] = await tx
      .select()
      .from(tenantAgentConfigs)
      .where(eq(tenantAgentConfigs.agentKey, agent.key));
    if (tenant?.status !== 'ACTIVE') {
      return finish('CANCELLED', reason('TenantInactive', 'The tenant is not active'));
    }
    if (config?.enabled === false) {
      return finish('CANCELLED', reason('AgentDisabled', 'The agent is disabled'));
    }
    if (config?.pausedAt) {
      // The task waits for the agent to be resumed.
      if (task.status === 'RUNNING') {
        await tx
          .update(tasks)
          .set({ status: 'QUEUED', ...released, updatedAt: new Date() })
          .where(eq(tasks.id, taskId));
        await refreshRunStatus(tx, task.workflowRunId);
      }
      return { kind: 'later', delayMs: PAUSED_DELAY_MS };
    }
    if (task.workflowRunId) {
      const [run] = await tx
        .select({ status: workflowRuns.status })
        .from(workflowRuns)
        .where(eq(workflowRuns.id, task.workflowRunId));
      if (run?.status === 'CANCELLED') return finish('CANCELLED', null);
    }
    if (config?.pinnedVersion && config.pinnedVersion !== agent.version) {
      return finish(
        'FAILED',
        reason(
          'VersionUnavailable',
          `Pinned version ${config.pinnedVersion} is not available (this build runs ${agent.version})`,
        ),
      );
    }

    const running = await tx.$count(
      tasks,
      and(
        eq(tasks.agentKey, agent.key),
        eq(tasks.status, 'RUNNING'),
        ne(tasks.id, taskId),
        gt(tasks.leaseExpiresAt, sql`now()`),
      ),
    );
    if (running >= agent.concurrency.perTenant) return { kind: 'later', delayMs: BUSY_DELAY_MS };

    const [version] = await tx
      .select({ id: agentVersions.id })
      .from(agentVersions)
      .where(and(eq(agentVersions.agentKey, agent.key), eq(agentVersions.version, agent.version)));
    if (!version) throw new InternalError(`Agent ${agent.key}@${agent.version} is not registered`);

    const executionId = uuidv7();
    const attempt = task.attemptCount + 1;
    const owner = `${workerId}:${executionId}`;
    await tx.insert(agentExecutions).values({
      id: executionId,
      tenantId,
      taskId,
      attempt,
      agentVersionId: version.id,
      modelConfig: agent.model,
    });
    await tx
      .update(tasks)
      .set({
        status: 'RUNNING',
        agentVersionId: version.id,
        attemptCount: attempt,
        nextAttemptAt: null,
        leaseOwner: owner,
        leaseExpiresAt: leased(leaseMs),
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, taskId));
    await refreshRunStatus(tx, task.workflowRunId);
    return {
      kind: 'claimed',
      task: {
        tenantId,
        taskId,
        executionId,
        workflowRunId: task.workflowRunId,
        attempt,
        input: task.input,
        rootTaskId: task.rootTaskId,
        traceContext: task.traceContext,
        lease: { taskId, owner },
      },
    };
  });
}

/** Links an execution to its trace, so that the one can be found from the other. */
export function setExecutionTrace(
  database: Database,
  { tenantId, executionId }: ClaimedTask,
  traceId: string,
): Promise<unknown> {
  return withTenant(database.db, tenantId, (tx) =>
    tx.update(agentExecutions).set({ traceId }).where(eq(agentExecutions.id, executionId)),
  );
}

/** Renews the lease and reports whether the task is still ours and wanted. */
export function heartbeat(
  database: Database,
  { tenantId, lease }: ClaimedTask,
  leaseMs: number,
): Promise<{ owned: boolean; cancelRequested: boolean }> {
  return withTenant(database.db, tenantId, async (tx) => {
    const [row] = await tx
      .update(tasks)
      .set({ leaseExpiresAt: leased(leaseMs) })
      .where(
        and(
          eq(tasks.id, lease.taskId),
          eq(tasks.leaseOwner, lease.owner),
          eq(tasks.status, 'RUNNING'),
        ),
      )
      .returning({ cancelRequestedAt: tasks.cancelRequestedAt });
    return { owned: row !== undefined, cancelRequested: Boolean(row?.cancelRequestedAt) };
  });
}

type StoredError = { retryable?: boolean } | null;

/**
 * The turns to resume from: this task's unbroken chain of interrupted or
 * retryable attempts with the same agent version. An attempt that failed for
 * good, or ran different behaviour, is not continued.
 */
export function loadHistory(database: Database, task: ClaimedTask): Promise<Turn[]> {
  return withTenant(database.db, task.tenantId, async (tx) => {
    const executions = await tx
      .select()
      .from(agentExecutions)
      .where(eq(agentExecutions.taskId, task.taskId))
      .orderBy(desc(agentExecutions.attempt));
    const [current, ...earlier] = executions;
    const chain = new Set<string>();
    for (const execution of earlier) {
      const resumable =
        execution.status === 'ABANDONED' ||
        execution.status === 'SUSPENDED' ||
        (['FAILED', 'TIMED_OUT'].includes(execution.status) &&
          (execution.error as StoredError)?.retryable === true);
      if (!resumable || execution.agentVersionId !== current?.agentVersionId) break;
      chain.add(execution.id);
    }
    if (chain.size === 0) return [];
    const steps = await tx
      .select({ executionId: executionSteps.executionId, content: executionSteps.content })
      .from(executionSteps)
      .innerJoin(agentExecutions, eq(agentExecutions.id, executionSteps.executionId))
      .where(eq(agentExecutions.taskId, task.taskId))
      .orderBy(asc(agentExecutions.attempt), asc(executionSteps.stepNo));
    return steps.filter((step) => chain.has(step.executionId)).map((step) => step.content as Turn);
  });
}

const stepKind = (turn: Turn) =>
  turn.type === 'assistant'
    ? 'MODEL_TURN'
    : turn.type === 'tool_results'
      ? 'TOOL_RESULT'
      : 'SYSTEM';

/** Persists a checkpoint and adds a model turn's tokens to the execution. */
export function recordStep(
  database: Database,
  task: ClaimedTask,
  stepNo: number,
  turn: Turn,
  latencyMs?: number,
): Promise<void> {
  return withTenant(database.db, task.tenantId, async (tx) => {
    await assertLease(tx, task.lease);
    const usage = turn.type === 'assistant' ? turn.usage : undefined;
    await tx.insert(executionSteps).values({
      id: uuidv7(),
      tenantId: task.tenantId,
      executionId: task.executionId,
      stepNo,
      kind: stepKind(turn),
      content: turn,
      tokens: usage ? usage.inputTokens + usage.outputTokens : null,
      latencyMs: latencyMs ?? null,
    });
    if (usage) {
      await tx
        .update(agentExecutions)
        .set({
          inputTokens: sql`${agentExecutions.inputTokens} + ${usage.inputTokens}`,
          outputTokens: sql`${agentExecutions.outputTokens} + ${usage.outputTokens}`,
          cacheReadTokens: sql`${agentExecutions.cacheReadTokens} + ${usage.cacheReadTokens}`,
        })
        .where(eq(agentExecutions.id, task.executionId));
    }
  });
}

export type Ending =
  | { readonly kind: 'succeeded'; readonly output: unknown }
  | { readonly kind: 'suspended' }
  | { readonly kind: 'cancelled' }
  /** The worker is stopping; hand the task back without using up an attempt. */
  | { readonly kind: 'released' }
  | { readonly kind: 'failed'; readonly error: unknown; readonly timedOut?: boolean };

export interface Ended {
  readonly status:
    | 'SUCCEEDED'
    | 'WAITING_APPROVAL'
    | 'CANCELLED'
    | 'QUEUED'
    | 'RETRY_SCHEDULED'
    | 'FAILED'
    | 'DEAD_LETTERED';
  /** Set when another attempt should be scheduled. */
  readonly retry?: { readonly attempt: number; readonly delayMs: number };
}

/**
 * Writes what a success changes in the domain and announces it, in the same
 * transaction that records the success.
 */
async function commitSuccess(
  tx: TenantTransaction,
  task: ClaimedTask,
  agent: AgentDefinition,
  output: unknown,
  completion: Completion | undefined,
): Promise<void> {
  const written = completion
    ? await completion.commit(tx, {
        tenantId: task.tenantId,
        taskId: task.taskId,
        executionId: task.executionId,
        workflowRunId: task.workflowRunId,
        input: task.input,
        output,
      })
    : [];
  const published = agent.publishes
    ? agent.publishes(agent.input.parse(task.input), output, { taskId: task.taskId })
    : [];
  for (const draft of [...published, ...written]) {
    await appendEvent(tx, {
      tenantId: task.tenantId,
      producer: {
        source: {
          kind: 'agent',
          agentKey: agent.key,
          agentVersion: agent.version,
          executionId: task.executionId,
        },
        emits: agent.emits,
      },
      draft,
      correlationId: task.workflowRunId ?? task.rootTaskId,
      causationId: task.taskId,
    });
  }
}

export interface EndOptions {
  /** The domain writes of the agent, applied when it succeeded. */
  readonly completion?: Completion | undefined;
  /** Jitter source for retry delays. */
  readonly random?: () => number;
}

/** Records how an execution ended: execution, task and run change together. */
export function endExecution(
  database: Database,
  task: ClaimedTask,
  agent: AgentDefinition,
  ending: Ending,
  { completion, random }: EndOptions = {},
): Promise<Ended> {
  if (completion && completion.agentKey !== agent.key) {
    throw new InternalError(`The completion is not for ${agent.key}`);
  }
  const commit = () =>
    withTenant(database.db, task.tenantId, async (tx): Promise<Ended> => {
      await assertLease(tx, task.lease);
      const [row] = await tx.select().from(tasks).where(eq(tasks.id, task.taskId)).for('update');
      if (!row) throw new InternalError('Task disappeared');

      const finish = async (
        executionStatus: typeof agentExecutions.$inferSelect.status,
        ended: Ended,
        changes: PgUpdateSetSource<typeof tasks> = {},
        error: ErrorRecord | null = null,
      ) => {
        await tx
          .update(agentExecutions)
          .set({ status: executionStatus, finishedAt: new Date(), error })
          .where(eq(agentExecutions.id, task.executionId));
        await tx
          .update(tasks)
          .set({
            status: ended.status,
            lastError: error,
            ...released,
            ...changes,
            updatedAt: new Date(),
          })
          .where(eq(tasks.id, task.taskId));
        await refreshRunStatus(tx, task.workflowRunId);
        return ended;
      };

      switch (ending.kind) {
        case 'succeeded':
          // The work is done, so a late cancellation request changes nothing.
          await commitSuccess(tx, task, agent, ending.output, completion);
          return finish('SUCCEEDED', { status: 'SUCCEEDED' }, { output: ending.output });
        case 'cancelled':
          return finish('CANCELLED', { status: 'CANCELLED' });
        case 'suspended': {
          if (row.cancelRequestedAt) return finish('CANCELLED', { status: 'CANCELLED' });
          // A person may have decided while the execution was still pausing.
          const next = await afterApprovals(tx, task.taskId);
          if (next === 'RESUME') {
            return finish('SUSPENDED', { status: 'QUEUED' }, { maxAttempts: row.maxAttempts + 1 });
          }
          if (next === 'CANCEL') {
            await refuseWaitingCalls(tx, task.taskId);
            return finish('SUSPENDED', { status: 'CANCELLED' }, {}, NOT_APPROVED);
          }
          return finish('SUSPENDED', { status: 'WAITING_APPROVAL' });
        }
        case 'released':
          return row.cancelRequestedAt
            ? finish('CANCELLED', { status: 'CANCELLED' })
            : finish('ABANDONED', { status: 'QUEUED' }, { maxAttempts: row.maxAttempts + 1 });
        case 'failed': {
          if (row.cancelRequestedAt) return finish('CANCELLED', { status: 'CANCELLED' });
          const error = errorRecord(ending.error);
          // Out of money is a decision to stop, not a fault of the task.
          if (ending.error instanceof BudgetExhaustedError) {
            return finish('CANCELLED', { status: 'CANCELLED' }, {}, error);
          }
          const executionStatus = ending.timedOut ? 'TIMED_OUT' : 'FAILED';
          if (!error.retryable) {
            return finish(executionStatus, { status: 'FAILED' }, {}, error);
          }
          if (task.attempt >= row.maxAttempts) {
            return finish(executionStatus, { status: 'DEAD_LETTERED' }, {}, error);
          }
          const delayMs = backoffMs(task.attempt, agent.retry.baseDelayMs, ending.error, random);
          return finish(
            executionStatus,
            { status: 'RETRY_SCHEDULED', retry: { attempt: task.attempt + 1, delayMs } },
            { nextAttemptAt: sql`now() + ${delayMs} * interval '1 millisecond'` },
            error,
          );
        }
      }
    });
  return withSpan(
    'execution.commit',
    { attributes: { 'growthpilot.ending': ending.kind } },
    commit,
  );
}
