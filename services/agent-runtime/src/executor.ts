import { runAgentLoop, type AgentDefinition, type Turn } from '@growthpilot/agent-sdk';
import type { ToolGateway } from '@growthpilot/control-plane';
import {
  activeTraceIds,
  claimTask,
  type Completion,
  endExecution,
  heartbeat,
  LeaseLostError,
  loadHistory,
  recordStep,
  setExecutionTrace,
  withSpan,
  type ClaimedTask,
  type Ended,
  type Ending,
  type Meter,
} from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import { AppError, InternalError, TimeoutError, type Logger } from '@growthpilot/shared';

import type { ModelResolver } from './models.js';

/** Abort reasons that decide how an execution ends. */
class CancelRequested extends InternalError {}
class WorkerStopping extends InternalError {}

export interface ExecutorDependencies {
  readonly database: Database;
  readonly gateway: ToolGateway;
  readonly models: ModelResolver;
  /** Limits and records what model calls cost. */
  readonly meter: Meter;
  /** The domain writes of agents that have any, by agent key. */
  readonly completions: ReadonlyMap<string, Completion>;
  readonly workerId: string;
  readonly leaseMs: number;
  readonly logger: Logger;
}

export type ExecutionOutcome =
  /** Offer the same job again after the delay. */
  | { readonly kind: 'later'; readonly delayMs: number }
  /** Schedule a new job for the next attempt. */
  | { readonly kind: 'retry'; readonly attempt: number; readonly delayMs: number }
  | { readonly kind: 'done'; readonly status: Ended['status'] | 'SKIPPED' | 'LEASE_LOST' };

/** Runs one attempt of one task from claim to recorded ending. */
export class TaskExecutor {
  private readonly active = new Set<AbortController>();
  private stopping = false;

  constructor(private readonly dependencies: ExecutorDependencies) {}

  /** Interrupts running work so that it can be handed back before the process exits. */
  stop(): void {
    this.stopping = true;
    for (const controller of this.active) controller.abort(new WorkerStopping('Worker stopping'));
  }

  async execute(
    job: { tenantId: string; taskId: string },
    agent: AgentDefinition,
  ): Promise<ExecutionOutcome> {
    if (this.stopping) return { kind: 'later', delayMs: 0 };
    const { database, workerId, leaseMs } = this.dependencies;
    const claim = await claimTask(database, { ...job, agent, workerId, leaseMs });
    if (claim.kind === 'later') return claim;
    if (claim.kind === 'skip') {
      this.dependencies.logger.info({ ...job, reason: claim.reason }, 'task skipped');
      return { kind: 'done', status: 'SKIPPED' };
    }
    const { task } = claim;
    return withSpan(
      'agent.execution',
      {
        parent: task.traceContext,
        attributes: {
          'growthpilot.tenant_id': task.tenantId,
          'growthpilot.task_id': task.taskId,
          'growthpilot.execution_id': task.executionId,
          'growthpilot.agent': agent.key,
          'growthpilot.agent_version': agent.version,
          'growthpilot.attempt': task.attempt,
        },
      },
      async (span) => {
        const ids = activeTraceIds();
        if (ids) {
          await setExecutionTrace(database, task, ids.traceId).catch((error: unknown) => {
            this.dependencies.logger.warn({ err: error }, 'could not record the trace ID');
          });
        }
        const outcome = await this.runClaimed(task, agent);
        span.setAttribute(
          'growthpilot.outcome',
          outcome.kind === 'done' ? outcome.status : outcome.kind,
        );
        return outcome;
      },
    );
  }

  private async runClaimed(task: ClaimedTask, agent: AgentDefinition): Promise<ExecutionOutcome> {
    const { database, leaseMs } = this.dependencies;
    const logger = this.dependencies.logger.child({
      tenantId: task.tenantId,
      taskId: task.taskId,
      executionId: task.executionId,
      workflowRunId: task.workflowRunId,
      agentKey: agent.key,
      agentVersion: agent.version,
      attempt: task.attempt,
    });
    const controller = new AbortController();
    this.active.add(controller);
    if (this.stopping) controller.abort(new WorkerStopping('Worker stopping'));

    const beat = async () => {
      const state = await heartbeat(database, task, leaseMs);
      if (!state.owned) controller.abort(new LeaseLostError());
      else if (state.cancelRequested) controller.abort(new CancelRequested('Cancelled'));
    };
    const heartbeats = setInterval(
      () => {
        beat().catch((error: unknown) => {
          logger.warn({ err: error }, 'heartbeat failed');
        });
      },
      Math.max(Math.floor(leaseMs / 3), 200),
    );
    const timeLimit = setTimeout(() => {
      controller.abort(new TimeoutError('The execution exceeded its time limit'));
    }, agent.limits.timeoutMs);

    try {
      logger.info('execution started');
      let ending: Ending;
      try {
        ending = await this.work(task, agent, controller.signal, logger);
      } catch (error) {
        const reason: unknown = controller.signal.aborted ? controller.signal.reason : error;
        if (reason instanceof LeaseLostError) throw reason;
        if (reason instanceof CancelRequested) ending = { kind: 'cancelled' };
        else if (reason instanceof WorkerStopping) ending = { kind: 'released' };
        else {
          logger.warn({ err: reason }, 'execution failed');
          ending = {
            kind: 'failed',
            error: reason,
            timedOut: controller.signal.aborted && reason instanceof TimeoutError,
          };
        }
      }
      const ended = await this.end(task, agent, ending, logger);
      logger.info({ status: ended.status }, 'execution ended');
      if (ended.retry) return { kind: 'retry', ...ended.retry };
      if (ended.status === 'QUEUED') return { kind: 'later', delayMs: 0 };
      return { kind: 'done', status: ended.status };
    } catch (error) {
      if (error instanceof LeaseLostError) {
        logger.warn('lease lost; another worker owns the task');
        return { kind: 'done', status: 'LEASE_LOST' };
      }
      throw error;
    } finally {
      clearInterval(heartbeats);
      clearTimeout(timeLimit);
      this.active.delete(controller);
    }
  }

  /**
   * Records the ending. A success whose domain writes are refused is recorded as
   * a failure of the attempt; nothing of the refused commit remains.
   */
  private async end(
    task: ClaimedTask,
    agent: AgentDefinition,
    ending: Ending,
    logger: Logger,
  ): Promise<Ended> {
    const { database, completions } = this.dependencies;
    const options = { completion: completions.get(agent.key) };
    try {
      return await endExecution(database, task, agent, ending, options);
    } catch (error) {
      // Anything unrecognised is left to the lease: the attempt is taken over.
      if (ending.kind !== 'succeeded' || error instanceof LeaseLostError) throw error;
      if (!(error instanceof AppError)) throw error;
      logger.warn({ err: error }, 'the result could not be committed');
      return endExecution(database, task, agent, { kind: 'failed', error }, options);
    }
  }

  private async work(
    task: ClaimedTask,
    agent: AgentDefinition,
    signal: AbortSignal,
    logger: Logger,
  ): Promise<Ending> {
    const { database, gateway, models } = this.dependencies;
    signal.throwIfAborted();
    const input = agent.input.safeParse(task.input);
    if (!input.success) {
      throw new InternalError('The stored task input no longer matches the agent’s schema');
    }
    const history: Turn[] = await loadHistory(database, task);
    const choice = models(agent, { input: input.data, attempt: task.attempt });
    const { model } = choice;
    const llm = this.dependencies.meter.wrap(choice.llm, {
      tenantId: task.tenantId,
      taskId: task.taskId,
      rootTaskId: task.rootTaskId,
      executionId: task.executionId,
      workflowRunId: task.workflowRunId,
      agentKey: agent.key,
      executionLimitMicros: BigInt(agent.limits.maxCostMicros),
      executionTimeoutMs: agent.limits.timeoutMs,
    });

    let stepNo = 0;
    let lastRecorded = performance.now();
    const result = await runAgentLoop(agent, input.data, {
      llm,
      model,
      history,
      signal,
      record: async (turn) => {
        const now = performance.now();
        await recordStep(database, task, stepNo, turn, Math.round(now - lastRecorded));
        lastRecorded = now;
        stepNo += 1;
      },
      invokeTool: (call) =>
        gateway.invoke(
          {
            tenantId: task.tenantId,
            executionId: task.executionId,
            workflowRunId: task.workflowRunId,
            rootTaskId: task.rootTaskId,
            agent,
            taskInput: input.data,
            lease: task.lease,
            signal,
            logger,
          },
          call,
          stepNo,
        ),
    });
    return result.status === 'succeeded'
      ? { kind: 'succeeded', output: result.output }
      : { kind: 'suspended' };
  }
}
