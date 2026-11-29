// Deciding what a task is waiting for (docs/AGENT_LIFECYCLE.md §8). A decision,
// the task's next state, the event and the audit entry commit together.
import {
  roleHasPermission,
  type ActionClass,
  type ApprovalResponse,
  type ListApprovalsQuery,
  type Role,
} from '@growthpilot/contracts';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type Clock,
} from '@growthpilot/shared';
import { and, desc, eq, lt, sql } from 'drizzle-orm';

import { appendEvent, APPROVAL_PRODUCER } from './events.js';
import { decodeCursor, encodeCursor } from './mapping.js';
import { canonicalJson, sha256Hex } from './registry.js';
import { refreshRunStatus } from './run-status.js';

const { approvals, tasks, toolCalls, policyDecisions, agentVersions } = schema;

export type ApprovalOutcome = 'APPROVED' | 'REJECTED' | 'EXPIRED';

type ApprovalRow = typeof approvals.$inferSelect;
type TaskRow = typeof tasks.$inferSelect;

/** Only an owner may decide these (docs/SECURITY.md §4). */
const OWNER_ONLY: ReadonlySet<ActionClass> = new Set(['FINANCIAL', 'CONTRACTUAL', 'IRREVERSIBLE']);
const OWNER_ONLY_REASONS: ReadonlySet<string> = new Set(['HARD_RULE_PRICING_EXCEPTION']);

export const approvalPayloadHash = (payload: { tool: string; input: unknown }): string =>
  sha256Hex(canonicalJson({ tool: payload.tool, input: payload.input }));

function mayResolve(role: Role, actionClass: ActionClass, reasonCode: string): boolean {
  const restricted = OWNER_ONLY.has(actionClass) || OWNER_ONLY_REASONS.has(reasonCode);
  return roleHasPermission(role, restricted ? 'approval:resolve_restricted' : 'approval:resolve');
}

/**
 * What a waiting task does once nothing it asked for is still undecided:
 * approved work continues, anything refused cancels the task.
 */
export async function afterApprovals(
  tx: TenantTransaction,
  taskId: string,
): Promise<'WAITING' | 'RESUME' | 'CANCEL'> {
  const open = await tx
    .select({ status: approvals.status })
    .from(approvals)
    .innerJoin(toolCalls, eq(toolCalls.id, approvals.toolCallId))
    .where(and(eq(approvals.taskId, taskId), eq(toolCalls.status, 'AWAITING_APPROVAL')));
  if (open.some((row) => row.status === 'REJECTED' || row.status === 'EXPIRED')) return 'CANCEL';
  return open.some((row) => row.status === 'PENDING') ? 'WAITING' : 'RESUME';
}

export interface Settlement {
  readonly tenantId: string;
  readonly approvalId: string;
  readonly outcome: ApprovalOutcome;
  /** The person deciding; absent for expiry. */
  readonly decidedBy?: { readonly userId: string; readonly role: Role; readonly ip?: string };
  readonly reason?: string;
  readonly now: number;
}

export type SettleResult =
  | { readonly kind: 'settled'; readonly resumeTaskId: string | null }
  /** The time to decide had passed; the approval was expired instead. */
  | { readonly kind: 'too_late'; readonly resumeTaskId: string | null }
  /** Expiry only: not pending, or not yet due. */
  | { readonly kind: 'unchanged' };

/** Records one outcome inside a tenant transaction. Dispatch any resumed task afterwards. */
export async function settleApproval(
  tx: TenantTransaction,
  settlement: Settlement,
): Promise<SettleResult> {
  const { tenantId, approvalId, decidedBy, now } = settlement;
  const [found] = await tx
    .select({ taskId: approvals.taskId })
    .from(approvals)
    .where(eq(approvals.id, approvalId));
  if (!found) throw new NotFoundError('Approval not found');
  // Lock order everywhere is the task first. This also waits for an execution
  // that is just recording that it paused.
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, found.taskId)).for('update');
  const [approval] = await tx.select().from(approvals).where(eq(approvals.id, approvalId));
  if (!task || !approval) throw new NotFoundError('Approval not found');

  const due = approval.expiresAt.getTime() <= now;
  if (settlement.outcome === 'EXPIRED') {
    if (approval.status !== 'PENDING' || !due) return { kind: 'unchanged' };
  } else {
    if (!decidedBy) throw new ForbiddenError('A person must decide an approval');
    const [decision] = await tx
      .select({ reasonCode: policyDecisions.reasonCode })
      .from(policyDecisions)
      .where(eq(policyDecisions.id, approval.policyDecisionId));
    if (!mayResolve(decidedBy.role, approval.actionClass, decision?.reasonCode ?? '')) {
      throw new ForbiddenError('Your role may not decide this approval');
    }
    if (approval.status !== 'PENDING') {
      throw new ConflictError(`This approval is already ${approval.status}`);
    }
    if (task.status !== 'WAITING_APPROVAL' && task.status !== 'RUNNING') {
      throw new ConflictError('The task is no longer waiting for this approval');
    }
    const payload = approval.actionPayload as { tool: string; input: unknown };
    if (approvalPayloadHash(payload) !== approval.payloadHash) {
      throw new ConflictError('The recorded action no longer matches what was requested');
    }
  }

  const outcome: ApprovalOutcome = due ? 'EXPIRED' : settlement.outcome;
  const byPerson = outcome === 'EXPIRED' ? undefined : decidedBy;
  const updated = await tx
    .update(approvals)
    .set({
      status: outcome,
      resolvedAt: new Date(now),
      // Only a person’s decision names a person.
      ...(byPerson
        ? { resolvedBy: byPerson.userId, decisionReason: settlement.reason ?? null }
        : {}),
    })
    .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'PENDING')))
    .returning({ id: approvals.id });
  if (updated.length === 0) return { kind: 'unchanged' };

  await appendEvent(tx, {
    tenantId,
    producer: APPROVAL_PRODUCER,
    draft: {
      eventType: 'APPROVAL_RESOLVED',
      schemaVersion: 1,
      entityRefs: [{ type: 'approval', id: approvalId }],
      payload: { approvalId, decision: outcome, taskId: task.id },
    },
    correlationId: task.workflowRunId ?? task.rootTaskId,
    causationId: task.id,
  });
  await recordAudit(tx, {
    tenantId,
    actorKind: byPerson ? 'user' : 'system',
    actorId: byPerson?.userId ?? 'approval-expiry',
    action: `approval.${outcome.toLowerCase()}`,
    targetRef: { type: 'approval', id: approvalId },
    ip: byPerson?.ip ?? null,
  });
  const resumeTaskId = await advanceTask(tx, task, now);
  return {
    kind: due && settlement.outcome !== 'EXPIRED' ? 'too_late' : 'settled',
    resumeTaskId,
  };
}

/** Moves a waiting task on. A task still running is moved when its execution ends. */
async function advanceTask(
  tx: TenantTransaction,
  task: TaskRow,
  now: number,
): Promise<string | null> {
  if (task.status !== 'WAITING_APPROVAL') return null;
  const next = await afterApprovals(tx, task.id);
  if (next === 'WAITING') return null;
  if (next === 'RESUME') {
    await tx
      .update(tasks)
      // Pausing for a person does not use up one of the task's attempts.
      .set({ status: 'QUEUED', maxAttempts: task.maxAttempts + 1, updatedAt: new Date(now) })
      .where(eq(tasks.id, task.id));
  } else {
    await tx
      .update(tasks)
      .set({ status: 'CANCELLED', lastError: NOT_APPROVED, updatedAt: new Date(now) })
      .where(eq(tasks.id, task.id));
    await refuseWaitingCalls(tx, task.id);
  }
  await refreshRunStatus(tx, task.workflowRunId);
  return next === 'RESUME' ? task.id : null;
}

export const NOT_APPROVED = {
  name: 'ApprovalNotGranted',
  message: 'A required approval was rejected or expired',
  retryable: false,
} as const;

/** Closes the calls of a task that will not continue. */
export async function refuseWaitingCalls(tx: TenantTransaction, taskId: string): Promise<void> {
  const waiting = await tx
    .select({ id: approvals.toolCallId })
    .from(approvals)
    .where(eq(approvals.taskId, taskId));
  for (const { id } of waiting) {
    if (!id) continue;
    await tx
      .update(toolCalls)
      .set({
        status: 'DENIED',
        output: { content: 'The action was not approved.', isError: true },
        updatedAt: new Date(),
      })
      .where(and(eq(toolCalls.id, id), eq(toolCalls.status, 'AWAITING_APPROVAL')));
  }
}

export interface ApprovalServiceDependencies {
  readonly database: Database;
  /** Hands a resumed task to its queue. */
  readonly dispatch: (tenantId: string, taskId: string) => Promise<void>;
  readonly clock: Clock;
}

export interface Viewer {
  readonly userId: string;
  readonly role: Role;
  readonly ip?: string;
}

export class ApprovalService {
  constructor(private readonly dependencies: ApprovalServiceDependencies) {}

  list(
    tenantId: string,
    query: ListApprovalsQuery,
    viewer: Viewer,
  ): Promise<{ data: ApprovalResponse[]; nextCursor: string | null }> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
    if (query.cursor !== undefined && !after) {
      throw new ValidationError('Request validation failed', {
        details: { errors: [{ path: 'cursor', message: 'Invalid cursor' }] },
      });
    }
    return withTenant(this.dependencies.database.db, tenantId, async (tx) => {
      const rows = await this.query(tx)
        .where(
          and(
            query.status ? eq(approvals.status, query.status) : undefined,
            after ? lt(approvals.id, after) : undefined,
          ),
        )
        .orderBy(desc(approvals.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        data: page.map((row) => toResponse(row, viewer)),
        nextCursor: rows.length > page.length && last ? encodeCursor(last.approval.id) : null,
      };
    });
  }

  get(tenantId: string, approvalId: string, viewer: Viewer): Promise<ApprovalResponse> {
    return withTenant(this.dependencies.database.db, tenantId, async (tx) => {
      const [row] = await this.query(tx).where(eq(approvals.id, approvalId));
      if (!row) throw new NotFoundError('Approval not found');
      return toResponse(row, viewer);
    });
  }

  async resolve(
    tenantId: string,
    approvalId: string,
    outcome: 'APPROVED' | 'REJECTED',
    reason: string,
    viewer: Viewer,
  ): Promise<ApprovalResponse> {
    const result = await withTenant(this.dependencies.database.db, tenantId, (tx) =>
      settleApproval(tx, {
        tenantId,
        approvalId,
        outcome,
        reason,
        decidedBy: viewer,
        now: this.dependencies.clock(),
      }),
    );
    if (result.kind !== 'unchanged' && result.resumeTaskId) {
      await this.dependencies.dispatch(tenantId, result.resumeTaskId);
    }
    // Reported after the commit, so that the expiry stays recorded.
    if (result.kind === 'too_late') throw new ConflictError('This approval has expired');
    return this.get(tenantId, approvalId, viewer);
  }

  private query(tx: TenantTransaction) {
    return tx
      .select({
        approval: approvals,
        agentKey: tasks.agentKey,
        agentVersion: agentVersions.version,
        reasonCode: policyDecisions.reasonCode,
        taskCostMicros: sql<string>`(
          select coalesce(sum(e.cost_micros), 0)::text from agent_executions e
           where e.task_id = ${tasks.id})`,
      })
      .from(approvals)
      .innerJoin(tasks, eq(tasks.id, approvals.taskId))
      .innerJoin(policyDecisions, eq(policyDecisions.id, approvals.policyDecisionId))
      .leftJoin(agentVersions, eq(agentVersions.id, tasks.agentVersionId));
  }
}

function toResponse(
  row: {
    approval: ApprovalRow;
    agentKey: string;
    agentVersion: string | null;
    reasonCode: string;
    taskCostMicros: string;
  },
  viewer: Viewer,
): ApprovalResponse {
  const { approval } = row;
  return {
    id: approval.id,
    status: approval.status,
    taskId: approval.taskId,
    agentKey: row.agentKey,
    agentVersion: row.agentVersion,
    actionClass: approval.actionClass,
    action: approval.actionPayload as ApprovalResponse['action'],
    reasonCode: row.reasonCode,
    taskCostMicros: row.taskCostMicros,
    canResolve:
      approval.status === 'PENDING' &&
      mayResolve(viewer.role, approval.actionClass, row.reasonCode),
    requestedAt: approval.requestedAt.toISOString(),
    expiresAt: approval.expiresAt.toISOString(),
    resolvedBy: approval.resolvedBy,
    resolvedAt: approval.resolvedAt?.toISOString() ?? null,
    decisionReason: approval.decisionReason,
  };
}
