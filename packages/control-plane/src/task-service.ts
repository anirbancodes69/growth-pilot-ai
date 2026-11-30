import type { AgentDefinition, EntityRef } from '@growthpilot/agent-sdk';
import type {
  CreateTaskRequest,
  CreateWorkflowRunRequest,
  ListTasksQuery,
  ListWorkflowRunsQuery,
  TaskDetailResponse,
  TaskResponse,
  WorkflowRunDetailResponse,
  WorkflowRunResponse,
} from '@growthpilot/contracts';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import {
  type Clock,
  ConflictError,
  ForbiddenError,
  type Logger,
  NotFoundError,
  uuidv7,
  ValidationError,
} from '@growthpilot/shared';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';

import { appendEvent, APPROVAL_PRODUCER } from './events.js';
import { requestHash, withIdempotency } from './idempotency.js';
import {
  decodeCursor,
  encodeCursor,
  toTaskResponse,
  toWorkflowRunResponse,
  type TaskRow,
} from './mapping.js';
import type { TaskQueue } from './queue.js';
import { refreshRunStatus } from './run-status.js';
import {
  assessFollowUp,
  assessRoot,
  MAX_CHAIN_TASKS,
  MAX_TASK_DEPTH,
  type FollowUp,
  type RootTask,
} from './task-guards.js';
import { currentTraceparent } from './tracing.js';
import { isFinished } from './task-state.js';

const { workflowRuns, tasks, agentExecutions, approvals, tenantAgentConfigs } = schema;

/** Kinds of workflow run an operator can start, and the agent that begins each. */
export const WORKFLOW_KINDS: Readonly<Record<string, { rootAgent: string }>> = {
  diagnostic_run: { rootAgent: 'system_diagnostic' },
};

export interface Actor {
  readonly kind: 'user' | 'agent' | 'system';
  readonly id: string;
  readonly ip?: string;
}

export interface NewTask extends Omit<CreateTaskRequest, 'workflowRunId'> {
  readonly workflowRunId?: string | undefined;
  /** Set when a task creates a task. */
  readonly parentTaskId?: string;
  readonly entity?: EntityRef | undefined;
}

export type ScheduleTarget =
  | {
      readonly kind: 'task';
      readonly agentKey: string;
      readonly input: Record<string, unknown>;
    }
  | { readonly kind: 'workflow_run'; readonly request: CreateWorkflowRunRequest };

export interface FollowUpTask extends FollowUp {
  readonly input: Readonly<Record<string, unknown>>;
}

export interface ChainStartTask extends RootTask {
  readonly input: Readonly<Record<string, unknown>>;
  readonly entity?: EntityRef | undefined;
}

export interface TaskServiceDependencies {
  readonly database: Database;
  readonly queue: TaskQueue;
  readonly agents: readonly AgentDefinition[];
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * False refuses people who start or retry a system agent. Work that already
   * runs, and the follow-ups it asks for, are unaffected. Defaults to true.
   */
  readonly systemAgentsEnabled?: boolean;
}

const invalid = (path: string, message: string) =>
  new ValidationError('Request validation failed', { details: { errors: [{ path, message }] } });

const errorSummary = (value: unknown) => value as TaskDetailResponse['lastError'];

/**
 * Creates and controls agent tasks. Status changes happen under row locks or
 * compare-and-set, so a change that loses a race has no effect.
 */
export class TaskService {
  constructor(private readonly dependencies: TaskServiceDependencies) {}

  async createTask(
    tenantId: string,
    request: NewTask,
    idempotencyKey: string,
    actor: Actor,
  ): Promise<TaskResponse> {
    const { response, replayed } = await withTenant(this.db, tenantId, (tx) =>
      withIdempotency(
        tx,
        {
          tenantId,
          key: idempotencyKey,
          hash: requestHash('POST /tasks', request),
          now: this.dependencies.clock(),
        },
        async () => {
          this.assertMayStart(request.agentKey, actor);
          return toTaskResponse(await this.insertTask(tx, tenantId, request, actor));
        },
      ),
    );
    if (!replayed) await this.dispatch(tenantId, response.id);
    return response;
  }

  async createWorkflowRun(
    tenantId: string,
    request: CreateWorkflowRunRequest,
    idempotencyKey: string,
    actor: Actor,
  ): Promise<WorkflowRunDetailResponse> {
    const kind = this.workflowKind(request.kind);

    const { response, replayed } = await withTenant(this.db, tenantId, (tx) =>
      withIdempotency(
        tx,
        {
          tenantId,
          key: idempotencyKey,
          hash: requestHash('POST /workflow-runs', request),
          now: this.dependencies.clock(),
        },
        async () => {
          this.assertMayStart(kind.rootAgent, actor);
          const runId = await this.insertRun(tx, tenantId, request, actor);
          await this.insertTask(
            tx,
            tenantId,
            { agentKey: kind.rootAgent, input: request.input, workflowRunId: runId },
            actor,
          );
          return this.runDetail(tx, runId);
        },
      ),
    );
    if (!replayed) {
      for (const task of response.tasks) await this.dispatch(tenantId, task.id);
    }
    return response;
  }

  /**
   * Creates a follow-up task inside the caller's transaction, once per dedupe key.
   * The caller must `dispatch` it after committing.
   */
  async insertFollowUp(
    tx: TenantTransaction,
    tenantId: string,
    request: FollowUpTask,
    actor: Actor,
  ): Promise<{ taskId: string; created: boolean }> {
    // Serialises creators of the same follow-up, so the second sees the first.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`follow-up:${tenantId}:${request.dedupeKey}`}))`,
    );
    const assessment = await assessFollowUp(tx, request);
    if (assessment.kind === 'exists') return { taskId: assessment.taskId, created: false };
    if (assessment.kind !== 'allowed') {
      throw new ConflictError(
        assessment.kind === 'loop'
          ? `Loop guard: ${assessment.reason}`
          : assessment.kind === 'target_disabled'
            ? 'This agent is disabled'
            : assessment.kind === 'budget_exhausted'
              ? 'The workflow run budget is exhausted'
              : 'The task chain was cancelled',
      );
    }
    const row = await this.insertTask(
      tx,
      tenantId,
      {
        agentKey: request.agentKey,
        input: { ...request.input },
        parentTaskId: request.parentTaskId,
        dedupeKey: request.dedupeKey,
        entity: request.entity,
      },
      actor,
    );
    return { taskId: row.id, created: true };
  }

  /**
   * Creates the first task of a new chain inside the caller's transaction, once
   * per dedupe key. The caller must `dispatch` it after committing.
   */
  async insertChainStart(
    tx: TenantTransaction,
    tenantId: string,
    request: ChainStartTask,
    actor: Actor,
  ): Promise<{ taskId: string; created: boolean }> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`chain-start:${tenantId}:${request.dedupeKey}`}))`,
    );
    const assessment = await assessRoot(tx, request);
    if (assessment.kind === 'exists') return { taskId: assessment.taskId, created: false };
    if (assessment.kind === 'target_disabled') throw new ConflictError('This agent is disabled');
    const row = await this.insertTask(
      tx,
      tenantId,
      {
        agentKey: request.agentKey,
        input: { ...request.input },
        dedupeKey: request.dedupeKey,
        entity: request.entity,
      },
      actor,
    );
    return { taskId: row.id, created: true };
  }

  /** Creates a follow-up task and hands it to its queue. */
  async createFollowUp(
    tenantId: string,
    request: FollowUpTask,
    actor: Actor,
  ): Promise<{ taskId: string }> {
    const { taskId } = await withTenant(this.db, tenantId, (tx) =>
      this.insertFollowUp(tx, tenantId, request, actor),
    );
    await this.dispatch(tenantId, taskId);
    return { taskId };
  }

  /**
   * Hands a committed task to its queue. If this fails the task stays QUEUED in
   * PostgreSQL, to be re-enqueued by the scheduler's reconciler (GP-1.18).
   */
  async dispatch(tenantId: string, taskId: string): Promise<void> {
    const task = await withTenant(this.db, tenantId, async (tx) => {
      await tx
        .update(tasks)
        .set({ status: 'QUEUED', updatedAt: new Date() })
        .where(and(eq(tasks.id, taskId), eq(tasks.status, 'PENDING')));
      const [row] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
      return row;
    });
    if (task?.status !== 'QUEUED') return;
    try {
      await this.dependencies.queue.enqueue({
        tenantId,
        taskId,
        agentKey: task.agentKey,
        attempt: task.attemptCount + 1,
      });
    } catch (error) {
      this.dependencies.logger.error({ err: error, taskId, tenantId }, 'could not enqueue task');
      return;
    }
    await withTenant(this.db, tenantId, (tx) =>
      tx.update(tasks).set({ dispatchedAt: new Date() }).where(eq(tasks.id, taskId)),
    );
  }

  /**
   * Creates the work of a schedule inside the caller's transaction, which must
   * also move the schedule on, so that one firing creates exactly one thing.
   * Dispatch the returned task after committing.
   */
  async insertScheduled(
    tx: TenantTransaction,
    tenantId: string,
    target: ScheduleTarget,
    actor: Actor,
  ): Promise<string> {
    if (target.kind === 'task') {
      const { agentKey, input } = target;
      return (await this.insertTask(tx, tenantId, { agentKey, input }, actor)).id;
    }
    const kind = this.workflowKind(target.request.kind);
    const runId = await this.insertRun(tx, tenantId, target.request, actor);
    const { input } = target.request;
    const root = { agentKey: kind.rootAgent, input, workflowRunId: runId };
    return (await this.insertTask(tx, tenantId, root, actor)).id;
  }

  getTask(tenantId: string, taskId: string): Promise<TaskDetailResponse> {
    return withTenant(this.db, tenantId, (tx) => this.taskDetail(tx, taskId));
  }

  listTasks(
    tenantId: string,
    query: ListTasksQuery,
  ): Promise<{ data: TaskResponse[]; nextCursor: string | null }> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
    if (query.cursor !== undefined && !after) throw invalid('cursor', 'Invalid cursor');
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(tasks)
        .where(
          and(
            query.status ? eq(tasks.status, query.status) : undefined,
            query.agentKey ? eq(tasks.agentKey, query.agentKey) : undefined,
            query.workflowRunId ? eq(tasks.workflowRunId, query.workflowRunId) : undefined,
            after ? lt(tasks.id, after) : undefined,
          ),
        )
        .orderBy(desc(tasks.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        data: page.map(toTaskResponse),
        nextCursor: rows.length > page.length && last ? encodeCursor(last.id) : null,
      };
    });
  }

  getWorkflowRun(tenantId: string, runId: string): Promise<WorkflowRunDetailResponse> {
    return withTenant(this.db, tenantId, (tx) => this.runDetail(tx, runId));
  }

  listWorkflowRuns(
    tenantId: string,
    query: ListWorkflowRunsQuery,
  ): Promise<{ data: WorkflowRunResponse[]; nextCursor: string | null }> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
    if (query.cursor !== undefined && !after) throw invalid('cursor', 'Invalid cursor');
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(workflowRuns)
        .where(
          and(
            query.status ? eq(workflowRuns.status, query.status) : undefined,
            after ? lt(workflowRuns.id, after) : undefined,
          ),
        )
        .orderBy(desc(workflowRuns.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        data: page.map(toWorkflowRunResponse),
        nextCursor: rows.length > page.length && last ? encodeCursor(last.id) : null,
      };
    });
  }

  /** Cancels a task and every task it created. A running task stops at its next checkpoint. */
  cancelTask(tenantId: string, taskId: string, actor: Actor): Promise<TaskDetailResponse> {
    return withTenant(this.db, tenantId, async (tx) => {
      const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
      if (!task) throw new NotFoundError('Task not found');
      // A dead-lettered task may still be discarded.
      if (isFinished(task.status) && task.status !== 'DEAD_LETTERED') {
        throw new ConflictError(`A ${task.status} task cannot be cancelled`);
      }
      const family = await tx.execute<{ id: string }>(sql`
        with recursive family as (
          select id from tasks where id = ${taskId}
          union
          select child.id from tasks child join family on child.parent_task_id = family.id
        )
        select id from family`);
      await this.cancel(
        tx,
        family.rows.map((row) => row.id),
      );
      await refreshRunStatus(tx, task.workflowRunId);
      await recordAudit(tx, {
        tenantId,
        actorKind: actor.kind,
        actorId: actor.id,
        action: 'task.cancelled',
        targetRef: { type: 'task', id: taskId },
        ip: actor.ip ?? null,
      });
      return this.taskDetail(tx, taskId);
    });
  }

  cancelWorkflowRun(
    tenantId: string,
    runId: string,
    actor: Actor,
  ): Promise<WorkflowRunDetailResponse> {
    return withTenant(this.db, tenantId, async (tx) => {
      // Lock order everywhere is tasks first, then the run.
      const members = () =>
        tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(eq(tasks.workflowRunId, runId))
          .orderBy(asc(tasks.id));
      await members().for('update');
      const [run] = await tx
        .select()
        .from(workflowRuns)
        .where(eq(workflowRuns.id, runId))
        .for('update');
      if (!run) throw new NotFoundError('Workflow run not found');
      if (['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(run.status)) {
        throw new ConflictError(`A ${run.status} workflow run cannot be cancelled`);
      }
      // Read again: holding the run lock, no further task can join it.
      const rows = await members();
      await this.cancel(
        tx,
        rows.map((row) => row.id),
      );
      await tx
        .update(workflowRuns)
        .set({ status: 'CANCELLED', updatedAt: new Date() })
        .where(eq(workflowRuns.id, runId));
      await recordAudit(tx, {
        tenantId,
        actorKind: actor.kind,
        actorId: actor.id,
        action: 'workflow_run.cancelled',
        targetRef: { type: 'workflow_run', id: runId },
        ip: actor.ip ?? null,
      });
      return this.runDetail(tx, runId);
    });
  }

  /** Manual retry of a failed or dead-lettered task, with a fresh set of attempts. */
  async retryTask(tenantId: string, taskId: string, actor: Actor): Promise<TaskDetailResponse> {
    await withTenant(this.db, tenantId, async (tx) => {
      const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for('update');
      if (!task) throw new NotFoundError('Task not found');
      if (task.status !== 'FAILED' && task.status !== 'DEAD_LETTERED') {
        throw new ConflictError(`A ${task.status} task cannot be retried`);
      }
      const agent = this.agent(task.agentKey);
      this.assertMayStart(task.agentKey, actor);
      await this.assertEnabled(tx, task.agentKey);
      if (task.workflowRunId) {
        const [run] = await tx
          .select()
          .from(workflowRuns)
          .where(eq(workflowRuns.id, task.workflowRunId))
          .for('update');
        if (run?.status === 'CANCELLED') {
          throw new ConflictError('The workflow run was cancelled');
        }
      }
      await tx
        .update(tasks)
        .set({
          status: 'QUEUED',
          maxAttempts: task.attemptCount + agent.retry.maxAttempts,
          nextAttemptAt: null,
          cancelRequestedAt: null,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, taskId));
      await refreshRunStatus(tx, task.workflowRunId);
      await recordAudit(tx, {
        tenantId,
        actorKind: actor.kind,
        actorId: actor.id,
        action: 'task.retried',
        targetRef: { type: 'task', id: taskId },
        ip: actor.ip ?? null,
      });
    });
    await this.dispatch(tenantId, taskId);
    return this.getTask(tenantId, taskId);
  }

  private workflowKind(name: string): { rootAgent: string } {
    const kind = Object.hasOwn(WORKFLOW_KINDS, name) ? WORKFLOW_KINDS[name] : undefined;
    if (!kind) throw invalid('kind', 'Unknown kind of workflow run');
    return kind;
  }

  private async insertRun(
    tx: TenantTransaction,
    tenantId: string,
    request: CreateWorkflowRunRequest,
    actor: Actor,
  ): Promise<string> {
    const runId = uuidv7();
    await tx.insert(workflowRuns).values({
      id: runId,
      tenantId,
      kind: request.kind,
      input: request.input,
      budgetMicros: BigInt(request.budgetMicros),
      ...(request.maxTasks === undefined ? {} : { maxTasks: request.maxTasks }),
      createdBy: actor.kind === 'user' ? actor.id : null,
    });
    await recordAudit(tx, {
      tenantId,
      actorKind: actor.kind,
      actorId: actor.id,
      action: 'workflow_run.created',
      targetRef: { type: 'workflow_run', id: runId },
      ip: actor.ip ?? null,
    });
    return runId;
  }

  private get db() {
    return this.dependencies.database.db;
  }

  private agent(key: string): AgentDefinition {
    const agent = this.dependencies.agents.find((candidate) => candidate.key === key);
    if (!agent) throw invalid('agentKey', 'Unknown agent');
    return agent;
  }

  private assertMayStart(agentKey: string, actor: Actor): void {
    if (
      actor.kind === 'user' &&
      this.dependencies.systemAgentsEnabled === false &&
      this.agent(agentKey).type === 'system'
    ) {
      throw new ForbiddenError('Diagnostic agents are switched off in this environment');
    }
  }

  private async assertEnabled(tx: TenantTransaction, agentKey: string): Promise<void> {
    const [config] = await tx
      .select()
      .from(tenantAgentConfigs)
      .where(eq(tenantAgentConfigs.agentKey, agentKey));
    if (config?.enabled === false) throw new ConflictError('This agent is disabled');
  }

  /** Every task is created here, so every guard applies to every caller. */
  private async insertTask(
    tx: TenantTransaction,
    tenantId: string,
    request: NewTask,
    actor: Actor,
  ): Promise<TaskRow> {
    const agent = this.agent(request.agentKey);
    await this.assertEnabled(tx, agent.key);
    const input = agent.input.safeParse(request.input);
    if (!input.success) {
      throw new ValidationError('Request validation failed', {
        details: {
          errors: input.error.issues.map((issue) => ({
            path: ['input', ...issue.path].join('.'),
            message: issue.message,
          })),
        },
      });
    }

    const id = uuidv7();
    let lineage = { parentTaskId: null as string | null, rootTaskId: id, depth: 0 };
    let workflowRunId = request.workflowRunId ?? null;
    if (request.parentTaskId) {
      // Lock order everywhere is tasks first, then the run.
      const [parent] = await tx
        .select()
        .from(tasks)
        .where(eq(tasks.id, request.parentTaskId))
        .for('share');
      if (!parent) throw new NotFoundError('Parent task not found');
      if (parent.status === 'CANCELLED' || parent.cancelRequestedAt) {
        throw new ConflictError('The task chain was cancelled');
      }
      if (parent.depth + 1 > MAX_TASK_DEPTH) {
        throw new ConflictError('Task chain is too deep (loop guard)');
      }
      lineage = { parentTaskId: parent.id, rootTaskId: parent.rootTaskId, depth: parent.depth + 1 };
      workflowRunId = parent.workflowRunId;
      if (!workflowRunId) {
        // One creator per chain at a time, so that the chain limit is exact.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`chain:${tenantId}:${parent.rootTaskId}`}))`,
        );
        const size = await tx.$count(tasks, eq(tasks.rootTaskId, parent.rootTaskId));
        if (size >= MAX_CHAIN_TASKS) {
          throw new ConflictError('The task chain reached its size limit (loop guard)');
        }
      }
    }
    if (workflowRunId) {
      // Locking the run makes the task limit exact under concurrency.
      const [run] = await tx
        .select()
        .from(workflowRuns)
        .where(eq(workflowRuns.id, workflowRunId))
        .for('update');
      if (!run) throw new NotFoundError('Workflow run not found');
      // A follow-up may arrive after every earlier task has finished, which
      // reopens the run. Cancellation alone is final.
      const closed = request.parentTaskId
        ? run.status === 'CANCELLED'
        : ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(run.status);
      if (closed) throw new ConflictError('The workflow run has finished');
      const existing = await tx.$count(tasks, eq(tasks.workflowRunId, workflowRunId));
      if (existing >= run.maxTasks) {
        throw new ConflictError('The workflow run reached its task limit (loop guard)');
      }
    }

    const [row] = await tx
      .insert(tasks)
      .values({
        id,
        tenantId,
        workflowRunId,
        agentKey: agent.key,
        input: input.data,
        priority: request.priority ?? 0,
        dedupeKey: request.dedupeKey ?? null,
        primaryEntityType: request.entity?.type ?? null,
        primaryEntityId: request.entity?.id ?? null,
        traceContext: currentTraceparent(),
        ...lineage,
        maxAttempts: agent.retry.maxAttempts,
        createdByKind: actor.kind,
        createdById: actor.id,
      })
      .onConflictDoNothing({ target: [tasks.tenantId, tasks.dedupeKey] })
      .returning();
    if (!row) throw new ConflictError('A task with this dedupe key already exists');
    await recordAudit(tx, {
      tenantId,
      actorKind: actor.kind,
      actorId: actor.id,
      action: 'task.created',
      targetRef: { type: 'task', id },
      ip: actor.ip ?? null,
    });
    if (request.parentTaskId) await refreshRunStatus(tx, workflowRunId);
    return row;
  }

  private async cancel(tx: TenantTransaction, taskIds: readonly string[]): Promise<void> {
    if (taskIds.length === 0) return;
    const now = new Date(this.dependencies.clock());
    // Running tasks are asked to stop; their worker records the cancellation.
    await tx
      .update(tasks)
      .set({ cancelRequestedAt: now, updatedAt: now })
      .where(and(inArray(tasks.id, [...taskIds]), eq(tasks.status, 'RUNNING')));
    const cancelled = await tx
      .update(tasks)
      .set({ status: 'CANCELLED', cancelRequestedAt: now, nextAttemptAt: null, updatedAt: now })
      .where(
        and(
          inArray(tasks.id, [...taskIds]),
          inArray(tasks.status, [
            'PENDING',
            'QUEUED',
            'RETRY_SCHEDULED',
            'WAITING_APPROVAL',
            'DEAD_LETTERED',
          ]),
        ),
      )
      .returning({ id: tasks.id });
    if (cancelled.length > 0) {
      const withdrawn = await tx
        .update(approvals)
        .set({ status: 'CANCELLED', resolvedAt: now })
        .where(
          and(
            inArray(
              approvals.taskId,
              cancelled.map((row) => row.id),
            ),
            eq(approvals.status, 'PENDING'),
          ),
        )
        .returning({ id: approvals.id, tenantId: approvals.tenantId, taskId: approvals.taskId });
      for (const approval of withdrawn) {
        const [task] = await tx.select().from(tasks).where(eq(tasks.id, approval.taskId));
        if (!task) continue;
        await appendEvent(tx, {
          tenantId: approval.tenantId,
          producer: APPROVAL_PRODUCER,
          draft: {
            eventType: 'APPROVAL_RESOLVED',
            schemaVersion: 1,
            entityRefs: [{ type: 'approval', id: approval.id }],
            payload: { approvalId: approval.id, decision: 'CANCELLED', taskId: task.id },
          },
          correlationId: task.workflowRunId ?? task.rootTaskId,
          causationId: task.id,
        });
      }
    }
  }

  private async taskDetail(tx: TenantTransaction, taskId: string): Promise<TaskDetailResponse> {
    const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
    if (!task) throw new NotFoundError('Task not found');
    const executions = await tx
      .select()
      .from(agentExecutions)
      .where(eq(agentExecutions.taskId, taskId))
      .orderBy(asc(agentExecutions.attempt));
    return {
      ...toTaskResponse(task),
      cancelRequested: task.cancelRequestedAt !== null,
      lastError: errorSummary(task.lastError),
      executions: executions.map((execution) => ({
        id: execution.id,
        attempt: execution.attempt,
        status: execution.status,
        startedAt: execution.startedAt.toISOString(),
        finishedAt: execution.finishedAt?.toISOString() ?? null,
        inputTokens: execution.inputTokens,
        outputTokens: execution.outputTokens,
        costMicros: execution.costMicros.toString(),
        error: errorSummary(execution.error),
      })),
    };
  }

  private async runDetail(
    tx: TenantTransaction,
    runId: string,
  ): Promise<WorkflowRunDetailResponse> {
    const [run] = await tx.select().from(workflowRuns).where(eq(workflowRuns.id, runId));
    if (!run) throw new NotFoundError('Workflow run not found');
    const rows = await tx
      .select()
      .from(tasks)
      .where(eq(tasks.workflowRunId, runId))
      .orderBy(asc(tasks.id));
    return { ...toWorkflowRunResponse(run), tasks: rows.map(toTaskResponse) };
  }
}
