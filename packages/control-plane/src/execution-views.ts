import type { Turn } from '@growthpilot/agent-sdk';
import type {
  ExecutionDetailResponse,
  ExecutionStep,
  ExecutionStepListResponse,
  TaskDetailResponse,
} from '@growthpilot/contracts';
import { schema, withTenant, type Database, type TenantTransaction } from '@growthpilot/db';
import { NotFoundError } from '@growthpilot/shared';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';

const {
  agentExecutions,
  agentVersions,
  approvals,
  executionSteps,
  policyDecisions,
  tasks,
  toolCalls,
} = schema;

// Read models for the operator: what one attempt did (FR-EXE-2).

async function findExecution(tx: TenantTransaction, executionId: string) {
  const [row] = await tx
    .select({
      execution: agentExecutions,
      agentKey: tasks.agentKey,
      version: agentVersions.version,
    })
    .from(agentExecutions)
    .innerJoin(tasks, eq(tasks.id, agentExecutions.taskId))
    .innerJoin(agentVersions, eq(agentVersions.id, agentExecutions.agentVersionId))
    .where(eq(agentExecutions.id, executionId));
  if (!row) throw new NotFoundError('Execution not found');
  return row;
}

const stepsOf = (tx: TenantTransaction, executionId: string) =>
  tx
    .select()
    .from(executionSteps)
    .where(eq(executionSteps.executionId, executionId))
    .orderBy(asc(executionSteps.stepNo));

/**
 * One attempt with its tool calls and policy decisions. A call keeps the record
 * of the attempt that asked for it, so a resumed attempt finds the calls it
 * answered through its steps.
 */
export function getExecution(
  database: Database,
  tenantId: string,
  executionId: string,
): Promise<ExecutionDetailResponse> {
  return withTenant(database.db, tenantId, async (tx) => {
    const { execution, agentKey, version } = await findExecution(tx, executionId);
    const turns = (await stepsOf(tx, executionId)).map((step) => step.content as Turn);
    const models = turns.flatMap((turn) => (turn.type === 'assistant' ? [turn.model] : []));
    const answered = turns.flatMap((turn) =>
      turn.type === 'tool_results' ? turn.results.map((result) => result.callId) : [],
    );
    const requested = eq(toolCalls.executionId, executionId);
    const calls = await tx
      .select()
      .from(toolCalls)
      .where(
        answered.length === 0
          ? requested
          : or(
              requested,
              // The key under which the gateway records a task's call.
              inArray(
                toolCalls.idempotencyKey,
                answered.map((callId) => `${execution.taskId}:${callId}`),
              ),
            ),
      )
      .orderBy(asc(toolCalls.id));
    const requests = calls.length
      ? await tx
          .select()
          .from(approvals)
          .where(
            inArray(
              approvals.toolCallId,
              calls.map((call) => call.id),
            ),
          )
          .orderBy(asc(approvals.id))
      : [];
    const decidedHere = and(
      sql`${policyDecisions.createdAt} >= ${execution.startedAt.toISOString()}::timestamptz - interval '1 minute'`,
      sql`${policyDecisions.resourceRef} ->> 'executionId' = ${executionId}`,
    );
    const originals = calls.map((call) => call.policyDecisionId);
    const decisions = await tx
      .select()
      .from(policyDecisions)
      .where(
        originals.length ? or(decidedHere, inArray(policyDecisions.id, originals)) : decidedHere,
      )
      .orderBy(asc(policyDecisions.id));

    return {
      id: execution.id,
      taskId: execution.taskId,
      agentKey,
      agentVersion: version,
      models: [...new Set(models)],
      traceId: execution.traceId,
      attempt: execution.attempt,
      status: execution.status,
      startedAt: execution.startedAt.toISOString(),
      finishedAt: execution.finishedAt?.toISOString() ?? null,
      inputTokens: execution.inputTokens,
      outputTokens: execution.outputTokens,
      cacheReadTokens: execution.cacheReadTokens,
      costMicros: execution.costMicros.toString(),
      error: execution.error as TaskDetailResponse['lastError'],
      toolCalls: calls.map((call) => {
        // The latest request is the one that counts.
        const approval = requests.findLast((request) => request.toolCallId === call.id);
        return {
          id: call.id,
          callId: call.callId,
          requestedHere: call.executionId === executionId,
          tool: call.toolKey,
          actionClass: call.actionClass,
          status: call.status,
          input: call.input,
          result: call.output as { content: string; isError: boolean } | null,
          latencyMs: call.latencyMs,
          createdAt: call.createdAt.toISOString(),
          policyDecisionId: call.policyDecisionId,
          approval: approval ? { id: approval.id, status: approval.status } : null,
        };
      }),
      policyDecisions: decisions.map((decision) => ({
        id: decision.id,
        tool: decision.toolKey,
        actionClass: decision.actionClass,
        decision: decision.decision,
        reasonCode: decision.reasonCode,
        policyVersion: decision.policyVersion,
        autonomyLevel: decision.effectiveAutonomyLevel,
        createdAt: decision.createdAt.toISOString(),
      })),
    };
  });
}

/** A stored turn without the provider's raw payload. */
function toStep(row: typeof executionSteps.$inferSelect): ExecutionStep {
  const turn = row.content as Turn;
  const assistant = turn.type === 'assistant' ? turn : undefined;
  return {
    stepNo: row.stepNo,
    kind: row.kind,
    createdAt: row.createdAt.toISOString(),
    latencyMs: row.latencyMs,
    tokens: row.tokens,
    text: turn.type === 'tool_results' ? null : turn.text,
    model: assistant?.model ?? null,
    stopReason: assistant?.stopReason ?? null,
    toolCalls:
      assistant?.toolCalls.map((call) => ({
        callId: call.id,
        name: call.name,
        input: call.input,
      })) ?? [],
    toolResults:
      turn.type === 'tool_results'
        ? turn.results.map(({ callId, content, isError }) => ({ callId, content, isError }))
        : [],
  };
}

export function listExecutionSteps(
  database: Database,
  tenantId: string,
  executionId: string,
): Promise<ExecutionStepListResponse> {
  return withTenant(database.db, tenantId, async (tx) => {
    await findExecution(tx, executionId);
    return { data: (await stepsOf(tx, executionId)).map(toStep) };
  });
}
