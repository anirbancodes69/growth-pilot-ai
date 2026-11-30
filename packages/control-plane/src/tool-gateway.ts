import {
  AmbiguousSideEffectError,
  isReadOnly,
  REQUEST_TASK_TOOL_KEY,
  requestTaskInputSchema,
  toolName,
  type AgentDefinition,
  type Tool,
  type ToolCall,
  type ToolContext,
  type ToolOutcome,
} from '@growthpilot/agent-sdk';
import { schema, withTenant, type Database, type TenantTransaction } from '@growthpilot/db';
import {
  evaluate,
  type AutonomyLevel,
  type PolicyDecision,
  type PolicyFacts,
} from '@growthpilot/policy';
import { AppError, InternalError, uuidv7, type Clock, type Logger } from '@growthpilot/shared';
import { and, desc, eq } from 'drizzle-orm';

import { approvalPayloadHash } from './approvals.js';
import { appendEvent, APPROVAL_PRODUCER } from './events.js';
import { assertLease, type Lease } from './lease.js';
import { assessFollowUp } from './task-guards.js';
import type { TaskService } from './task-service.js';
import { withSpan } from './tracing.js';

const { tenants, tenantAgentConfigs, workflowRuns, policyDecisions, toolCalls, approvals } = schema;

/** Highest autonomy this release supports (docs/AUTONOMY_POLICY.md §2). */
const PLATFORM_MAXIMUM_AUTONOMY: AutonomyLevel = 1;
const APPROVAL_LIFETIME_MS = 7 * 24 * 60 * 60 * 1_000;
const MAX_RESULT_LENGTH = 50_000;

export interface RiskFacts {
  readonly recipient: PolicyFacts['recipient'];
  readonly pricingException: boolean;
  readonly sensitive: boolean;
}

/**
 * Supplies facts about a specific call: who would be contacted, and whether the
 * action is a pricing exception or sensitive.
 */
export type RiskAssessor = (tool: Tool, input: unknown, tenantId: string) => Promise<RiskFacts>;

/**
 * Until suppression lists and recipient rules exist (Phase 3), nobody may be
 * contacted: every recipient is treated as suppressed.
 */
export const REFUSE_ALL_CONTACT: RiskAssessor = () =>
  Promise.resolve({
    recipient: { suppressed: true, doNotContact: true, jurisdiction: 'UNKNOWN' },
    pricingException: false,
    sensitive: false,
  });

export interface ToolGatewayDependencies {
  readonly database: Database;
  readonly externalCommunicationEnabled: boolean;
  readonly clock: Clock;
  readonly assessRisk?: RiskAssessor;
  /** Needed by agents that may ask for follow-up tasks. */
  readonly tasks?: TaskService;
}

export interface GatewayExecution {
  readonly tenantId: string;
  readonly executionId: string;
  readonly workflowRunId: string | null;
  readonly rootTaskId: string;
  readonly agent: AgentDefinition;
  /** The task's validated input, for tools bound to it. */
  readonly taskInput?: unknown;
  readonly lease: Lease;
  readonly signal: AbortSignal;
  readonly logger: Logger;
}

type CallRow = typeof toolCalls.$inferSelect;

interface StoredResult {
  readonly content: string;
  readonly isError: boolean;
}

/** One requested call creates at most one task. */
const requestDedupeKey = (idempotencyKey: string) => `request:${idempotencyKey}`;

const result = (content: string, isError = false): ToolOutcome => ({
  kind: 'result',
  content,
  isError,
});

type Prepared =
  | { readonly run: true; readonly callRowId: string }
  | { readonly run: false; readonly outcome: ToolOutcome };

/**
 * The only route from an agent to a side effect (ADR-0008). Every call is
 * validated, decided by the policy engine, recorded, and executed at most once.
 */
export class ToolGateway {
  constructor(private readonly dependencies: ToolGatewayDependencies) {}

  invoke(execution: GatewayExecution, call: ToolCall, stepNo: number): Promise<ToolOutcome> {
    const tool = execution.agent.tools.find((candidate) => toolName(candidate.key) === call.name);
    return withSpan(
      'tool.invoke',
      {
        attributes: {
          // Never the arguments or the result: those can carry personal data.
          'growthpilot.tool': tool?.key ?? 'unknown',
          'growthpilot.action_class': tool?.actionClass ?? 'unknown',
        },
      },
      async (span) => {
        const outcome = await this.handle(execution, call, stepNo);
        span.setAttribute(
          'growthpilot.outcome',
          outcome.kind === 'result' ? (outcome.isError ? 'error' : 'ok') : outcome.kind,
        );
        return outcome;
      },
    );
  }

  private async handle(
    execution: GatewayExecution,
    call: ToolCall,
    stepNo: number,
  ): Promise<ToolOutcome> {
    const tool = execution.agent.tools.find((candidate) => toolName(candidate.key) === call.name);
    if (!tool) {
      execution.logger.warn({ tool: call.name }, 'model requested a tool the agent does not have');
      return result('There is no such tool.', true);
    }
    const input = tool.input.safeParse(call.input);
    if (!input.success) {
      const issues = input.error.issues
        .slice(0, 10)
        .map((issue) => `${issue.path.join('.') || '(input)'}: ${issue.message}`);
      return result(`The tool input is invalid:\n${issues.join('\n')}`, true);
    }

    // Stable across resumption: the same requested call maps to the same record.
    const idempotencyKey = `${execution.lease.taskId}:${call.id}`;
    const prepared = await this.prepare(execution, tool, input.data, call, stepNo, idempotencyKey);
    if (!prepared.run) return prepared.outcome;
    return this.run(execution, tool, input.data, prepared.callRowId, idempotencyKey);
  }

  private async prepare(
    execution: GatewayExecution,
    tool: Tool,
    input: unknown,
    call: ToolCall,
    stepNo: number,
    idempotencyKey: string,
  ): Promise<Prepared> {
    const risk = await (this.dependencies.assessRisk ?? REFUSE_ALL_CONTACT)(
      tool,
      input,
      execution.tenantId,
    );
    const payloadHash = approvalPayloadHash({ tool: tool.key, input });

    const prepared = await withTenant(
      this.dependencies.database.db,
      execution.tenantId,
      async (tx): Promise<Prepared | { ambiguous: true }> => {
        await assertLease(tx, execution.lease);
        const [existing] = await tx
          .select()
          .from(toolCalls)
          .where(eq(toolCalls.idempotencyKey, idempotencyKey))
          .for('update');
        if (existing) {
          // A recorded result answers only the call that produced it.
          const recorded = approvalPayloadHash({ tool: existing.toolKey, input: existing.input });
          if (recorded !== payloadHash) {
            return {
              run: false,
              outcome: result('This call ID was already used for a different action.', true),
            };
          }
          return this.resume(tx, execution, tool, existing, { risk, input, payloadHash });
        }

        const decision = await this.decide(tx, execution, tool, risk, input, idempotencyKey);
        const decisionId = await this.recordDecision(tx, execution, tool, decision);
        const callRowId = uuidv7();
        const denied = decision.decision === 'DENY';
        await tx.insert(toolCalls).values({
          id: callRowId,
          tenantId: execution.tenantId,
          executionId: execution.executionId,
          stepNo,
          callId: call.id,
          toolKey: tool.key,
          actionClass: tool.actionClass,
          input,
          status: denied
            ? 'DENIED'
            : decision.decision === 'ALLOW'
              ? 'STARTED'
              : 'AWAITING_APPROVAL',
          ...(denied ? { output: this.denial(decision) } : {}),
          idempotencyKey,
          policyDecisionId: decisionId,
        });
        if (denied) {
          const stored = this.denial(decision);
          return { run: false, outcome: result(stored.content, true) };
        }
        if (decision.decision === 'ALLOW') return { run: true, callRowId };

        const approvalId = uuidv7();
        const now = this.dependencies.clock();
        const expiresAt = new Date(now + APPROVAL_LIFETIME_MS);
        await tx.insert(approvals).values({
          id: approvalId,
          tenantId: execution.tenantId,
          taskId: execution.lease.taskId,
          toolCallId: callRowId,
          policyDecisionId: decisionId,
          actionClass: tool.actionClass,
          actionPayload: { tool: tool.key, input },
          payloadHash,
          requestedAt: new Date(now),
          expiresAt,
        });
        await appendEvent(tx, {
          tenantId: execution.tenantId,
          producer: APPROVAL_PRODUCER,
          draft: {
            eventType: 'APPROVAL_REQUESTED',
            schemaVersion: 1,
            entityRefs: [{ type: 'approval', id: approvalId }],
            payload: {
              approvalId,
              actionClass: tool.actionClass,
              subjectRef: { type: 'tool_call', id: callRowId },
              expiresAt: expiresAt.toISOString(),
            },
          },
          correlationId: execution.workflowRunId ?? execution.rootTaskId,
          causationId: execution.lease.taskId,
        });
        return { run: false, outcome: { kind: 'approval_required', approvalId } };
      },
    );
    // Thrown after commit, so the FAILED record survives.
    if ('ambiguous' in prepared) {
      throw new AmbiguousSideEffectError(
        `It is unknown whether ${tool.key} took effect before an interruption. Check before retrying.`,
      );
    }
    return prepared;
  }

  /** A call that was recorded before: repeat its answer, or continue it safely. */
  private async resume(
    tx: TenantTransaction,
    execution: GatewayExecution,
    tool: Tool,
    existing: CallRow,
    { risk, input, payloadHash }: { risk: RiskFacts; input: unknown; payloadHash: string },
  ): Promise<Prepared | { ambiguous: true }> {
    const stored = () => {
      const output = existing.output as StoredResult | null;
      return output ? result(output.content, output.isError) : result('No result recorded.', true);
    };
    const refuse = async (content: string): Promise<Prepared> => {
      await tx
        .update(toolCalls)
        .set({ status: 'DENIED', output: { content, isError: true }, updatedAt: new Date() })
        .where(eq(toolCalls.id, existing.id));
      return { run: false, outcome: result(content, true) };
    };
    const latestApproval = async () => {
      const [approval] = await tx
        .select()
        .from(approvals)
        .where(eq(approvals.toolCallId, existing.id))
        .orderBy(desc(approvals.id))
        .limit(1);
      return approval;
    };
    // Anything about to run is decided again: circumstances may have changed.
    const reconsider = async (): Promise<Prepared> => {
      const approval = await latestApproval();
      if (approval && approval.payloadHash !== payloadHash) {
        return refuse('The action differs from the one that was approved.');
      }
      const decision = await this.decide(tx, execution, tool, risk, input, existing.idempotencyKey);
      await this.recordDecision(tx, execution, tool, decision);
      // An approval never overrides a denial that applies now (suppression, disabled tool…).
      if (decision.decision === 'DENY') return refuse(this.denial(decision).content);
      if (decision.decision === 'REQUIRE_APPROVAL' && approval?.status !== 'APPROVED') {
        return refuse('The action now requires approval and has none.');
      }
      await tx
        .update(toolCalls)
        .set({ status: 'STARTED', updatedAt: new Date() })
        .where(eq(toolCalls.id, existing.id));
      return { run: true, callRowId: existing.id };
    };

    switch (existing.status) {
      case 'SUCCEEDED':
      case 'FAILED':
      case 'DENIED':
        return { run: false, outcome: stored() };
      case 'STARTED': {
        if (tool.idempotent) return reconsider();
        await tx
          .update(toolCalls)
          .set({
            status: 'FAILED',
            output: { content: 'Outcome unknown after an interruption.', isError: true },
            updatedAt: new Date(),
          })
          .where(eq(toolCalls.id, existing.id));
        return { ambiguous: true };
      }
      case 'AWAITING_APPROVAL': {
        const approval = await latestApproval();
        if (!approval) throw new InternalError('A call awaits an approval that does not exist');
        if (approval.status === 'PENDING') {
          return { run: false, outcome: { kind: 'approval_required', approvalId: approval.id } };
        }
        if (approval.status !== 'APPROVED') {
          return refuse(`The action was not approved (${approval.status}).`);
        }
        return reconsider();
      }
    }
  }

  private taskRequests(
    execution: GatewayExecution,
    idempotencyKey: string,
  ): Pick<ToolContext, 'requestTask'> {
    const { tasks } = this.dependencies;
    if (!tasks) return {};
    return {
      requestTask: (request) =>
        tasks.createFollowUp(
          execution.tenantId,
          {
            ...request,
            parentTaskId: execution.lease.taskId,
            dedupeKey: requestDedupeKey(idempotencyKey),
          },
          { kind: 'agent', id: execution.agent.key },
        ),
    };
  }

  private denial(decision: PolicyDecision): StoredResult {
    return { content: `Denied by policy: ${decision.reasonCode}`, isError: true };
  }

  private async decide(
    tx: TenantTransaction,
    execution: GatewayExecution,
    tool: Tool,
    risk: RiskFacts,
    input: unknown,
    idempotencyKey: string,
  ): Promise<PolicyDecision> {
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, execution.tenantId));
    const [config] = await tx
      .select()
      .from(tenantAgentConfigs)
      .where(
        and(
          eq(tenantAgentConfigs.tenantId, execution.tenantId),
          eq(tenantAgentConfigs.agentKey, execution.agent.key),
        ),
      );
    const [run] = execution.workflowRunId
      ? await tx.select().from(workflowRuns).where(eq(workflowRuns.id, execution.workflowRunId))
      : [];
    const delegation = await this.assessDelegation(tx, execution, tool, input, idempotencyKey);
    return evaluate({
      actionClass: tool.actionClass,
      facts: {
        tenantActive: tenant?.status === 'ACTIVE',
        agentEnabled: config?.enabled ?? true,
        toolAllowed: execution.agent.tools.includes(tool),
        toolEnabled: !(config?.toolOverrides.disabled ?? []).includes(tool.key),
        // Every record is read under this tenant's row-level security.
        resourceInTenant: true,
        externalCommunicationEnabled: this.dependencies.externalCommunicationEnabled,
        recipient: risk.recipient,
        loopGuardTripped: delegation.loopGuardTripped,
        delegation: delegation.facts,
        rateLimited: false,
        budgetRemainingMicros: run ? run.budgetMicros - run.spentMicros : null,
        pricingException: risk.pricingException,
        sensitive: risk.sensitive,
        autonomy: {
          tenant: (tenant?.defaultAutonomyLevel ?? 1) as AutonomyLevel,
          agent: (config?.autonomyLevel ?? null) as AutonomyLevel | null,
          campaign: null,
          platformMaximum: PLATFORM_MAXIMUM_AUTONOMY,
        },
        toolPolicy: 'default',
      },
    });
  }

  /** Facts about a request for another task; none for other tools. */
  private async assessDelegation(
    tx: TenantTransaction,
    execution: GatewayExecution,
    tool: Tool,
    input: unknown,
    idempotencyKey: string,
  ): Promise<{ facts: PolicyFacts['delegation']; loopGuardTripped: boolean }> {
    if (tool.key !== REQUEST_TASK_TOOL_KEY) return { facts: null, loopGuardTripped: false };
    const request = requestTaskInputSchema.parse(input);
    const assessment = await assessFollowUp(tx, {
      parentTaskId: execution.lease.taskId,
      agentKey: request.agentKey,
      entity: request.entity,
      dedupeKey: requestDedupeKey(idempotencyKey),
    });
    return {
      facts: {
        allowed:
          this.dependencies.tasks !== undefined &&
          execution.agent.mayRequest.includes(request.agentKey) &&
          assessment.kind !== 'cancelled',
        targetEnabled: assessment.kind !== 'target_disabled',
      },
      loopGuardTripped: assessment.kind === 'loop',
    };
  }

  private async recordDecision(
    tx: TenantTransaction,
    execution: GatewayExecution,
    tool: Tool,
    decision: PolicyDecision,
  ): Promise<string> {
    const id = uuidv7();
    await tx.insert(policyDecisions).values({
      id,
      tenantId: execution.tenantId,
      subjectKind: 'agent',
      subjectId: `${execution.agent.key}@${execution.agent.version}`,
      actionClass: tool.actionClass,
      toolKey: tool.key,
      resourceRef: { taskId: execution.lease.taskId, executionId: execution.executionId },
      decision: decision.decision,
      reasonCode: decision.reasonCode,
      policyIds: [...decision.policyIds],
      policyVersion: decision.policyVersion,
      effectiveAutonomyLevel: decision.effectiveAutonomyLevel,
    });
    return id;
  }

  private async run(
    execution: GatewayExecution,
    tool: Tool,
    input: unknown,
    callRowId: string,
    idempotencyKey: string,
  ): Promise<ToolOutcome> {
    const readOnly = isReadOnly(tool.actionClass);
    const timeout = AbortSignal.timeout(tool.timeoutMs);
    // Cancellation stops reads at once; an effect already in flight is allowed to
    // finish, so that what happened is known and recorded.
    const signal = readOnly ? AbortSignal.any([execution.signal, timeout]) : timeout;
    const started = performance.now();

    const record = async (status: 'SUCCEEDED' | 'FAILED', stored: StoredResult) => {
      // Recorded even if the lease has been lost: it is what actually happened.
      await withTenant(this.dependencies.database.db, execution.tenantId, (tx) =>
        tx
          .update(toolCalls)
          .set({
            status,
            output: stored,
            latencyMs: Math.round(performance.now() - started),
            updatedAt: new Date(),
          })
          .where(eq(toolCalls.id, callRowId)),
      );
      return result(stored.content, stored.isError);
    };
    const failure = (content: string) => record('FAILED', { content, isError: true });

    let abort: (() => void) | undefined;
    try {
      const aborted = new Promise<never>((_resolve, reject) => {
        abort = () => {
          reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
        };
        signal.addEventListener('abort', abort, { once: true });
      });
      // A tool that ignores its signal cannot hold the execution past its limit.
      const raw = await Promise.race([
        tool.execute(input, {
          tenantId: execution.tenantId,
          taskId: execution.lease.taskId,
          executionId: execution.executionId,
          workflowRunId: execution.workflowRunId,
          agentKey: execution.agent.key,
          taskInput: execution.taskInput,
          idempotencyKey,
          signal,
          logger: execution.logger,
          ...this.taskRequests(execution, idempotencyKey),
        }),
        aborted,
      ]);
      const output = tool.output.safeParse(raw);
      if (!output.success) {
        execution.logger.error({ tool: tool.key }, 'tool returned output that fails its schema');
        return await failure('The tool returned an invalid result.');
      }
      const content = JSON.stringify(output.data);
      return await record('SUCCEEDED', {
        content:
          content.length > MAX_RESULT_LENGTH
            ? `${content.slice(0, MAX_RESULT_LENGTH)} …(truncated)`
            : content,
        isError: false,
      });
    } catch (error) {
      // Interrupted reading: leave the call STARTED, to be repeated on resumption.
      if (readOnly && execution.signal.aborted) throw execution.signal.reason;
      const unknownOutcome =
        error instanceof AmbiguousSideEffectError || (timeout.aborted && !tool.idempotent);
      execution.logger.warn({ err: error, tool: tool.key }, 'tool call failed');
      if (unknownOutcome) {
        await failure('The outcome of this action is unknown.');
        throw new AmbiguousSideEffectError(
          `It is unknown whether ${tool.key} took effect. Check before retrying.`,
          { cause: error },
        );
      }
      if (timeout.aborted) return await failure('The tool timed out.');
      return await failure(error instanceof AppError ? error.message : 'The tool failed.');
    } finally {
      if (abort) signal.removeEventListener('abort', abort);
    }
  }
}
