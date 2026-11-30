// What a successful task writes to the domain (ADR-0022): committed with the
// success and the events that announce it, or not at all.
import type { AgentDefinition, EventDraft } from '@growthpilot/agent-sdk';
import type { TenantTransaction } from '@growthpilot/db';

export interface CompletedTask<TInput, TOutput> {
  readonly tenantId: string;
  readonly taskId: string;
  readonly executionId: string;
  readonly workflowRunId: string | null;
  readonly input: TInput;
  readonly output: TOutput;
}

export interface Completion {
  readonly agentKey: string;
  /**
   * Writes the domain rows of a successful task inside its commit and returns any
   * further events to announce; the agent must declare their types in `emits`.
   * Throwing an `AppError` rolls everything back and fails the attempt, which is
   * repeated if the error is retryable.
   */
  commit(
    tx: TenantTransaction,
    task: CompletedTask<unknown, unknown>,
  ): Promise<readonly EventDraft[]>;
}

/** Types a completion by its agent, whose schemas check what it receives. */
export function defineCompletion<TInput, TOutput>(
  agent: AgentDefinition<TInput, TOutput>,
  commit: (
    tx: TenantTransaction,
    task: CompletedTask<TInput, TOutput>,
  ) => Promise<readonly EventDraft[]>,
): Completion {
  return Object.freeze({
    agentKey: agent.key,
    commit: (tx: TenantTransaction, task: CompletedTask<unknown, unknown>) =>
      commit(tx, {
        ...task,
        input: agent.input.parse(task.input),
        output: agent.output.parse(task.output),
      }),
  });
}
