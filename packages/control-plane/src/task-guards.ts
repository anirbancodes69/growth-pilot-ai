// The conditions for creating a follow-up task (docs/ORCHESTRATION.md §5, §6),
// shared by agent requests and event subscriptions.
import type { EntityRef } from '@growthpilot/agent-sdk';
import { schema, type TenantTransaction } from '@growthpilot/db';
import { eq, sql } from 'drizzle-orm';

const { tasks, tenantAgentConfigs, workflowRuns } = schema;

/** Longest chain of tasks creating tasks. */
export const MAX_TASK_DEPTH = 6;
/**
 * Most tasks one chain may hold when it belongs to no workflow run; a run sets its
 * own limit. Depth alone does not bound a chain that fans out.
 */
export const MAX_CHAIN_TASKS = 100;

export interface FollowUp {
  readonly parentTaskId: string;
  readonly agentKey: string;
  readonly entity?: EntityRef | undefined;
  readonly dedupeKey: string;
}

export type FollowUpAssessment =
  /** The task already exists: creating it again changes nothing. */
  | { readonly kind: 'exists'; readonly taskId: string }
  | { readonly kind: 'allowed' }
  | { readonly kind: 'loop'; readonly reason: 'depth' | 'cycle' | 'task_limit' }
  | { readonly kind: 'target_disabled' }
  /** The workflow run has nothing left to spend. */
  | { readonly kind: 'budget_exhausted' }
  /** The chain was cancelled; nothing further should start. */
  | { readonly kind: 'cancelled' };

export interface RootTask {
  readonly agentKey: string;
  readonly dedupeKey: string;
}

export type RootAssessment = Extract<
  FollowUpAssessment,
  { kind: 'exists' | 'allowed' | 'target_disabled' }
>;

/**
 * The conditions for a task that begins its own chain. There is no ancestor to
 * guard against: only events no task caused may begin one.
 */
export async function assessRoot(
  tx: TenantTransaction,
  { agentKey, dedupeKey }: RootTask,
): Promise<RootAssessment> {
  const [existing] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.dedupeKey, dedupeKey));
  if (existing) return { kind: 'exists', taskId: existing.id };
  return (await isEnabled(tx, agentKey)) ? { kind: 'allowed' } : { kind: 'target_disabled' };
}

async function isEnabled(tx: TenantTransaction, agentKey: string): Promise<boolean> {
  const [config] = await tx
    .select({ enabled: tenantAgentConfigs.enabled })
    .from(tenantAgentConfigs)
    .where(eq(tenantAgentConfigs.agentKey, agentKey));
  return config?.enabled !== false;
}

export async function assessFollowUp(
  tx: TenantTransaction,
  { parentTaskId, agentKey, entity, dedupeKey }: FollowUp,
): Promise<FollowUpAssessment> {
  const [existing] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.dedupeKey, dedupeKey));
  if (existing) return { kind: 'exists', taskId: existing.id };

  const [parent] = await tx.select().from(tasks).where(eq(tasks.id, parentTaskId));
  if (!parent || parent.status === 'CANCELLED' || parent.cancelRequestedAt) {
    return { kind: 'cancelled' };
  }
  if (parent.depth + 1 > MAX_TASK_DEPTH) return { kind: 'loop', reason: 'depth' };

  if (entity) {
    const repeated = await tx.execute(sql`
      with recursive chain as (
        select id, parent_task_id, agent_key, primary_entity_type, primary_entity_id
          from tasks where id = ${parentTaskId}
        union
        select t.id, t.parent_task_id, t.agent_key, t.primary_entity_type, t.primary_entity_id
          from tasks t join chain c on t.id = c.parent_task_id
      )
      select 1 from chain
       where agent_key = ${agentKey} and primary_entity_type = ${entity.type}
         and primary_entity_id = ${entity.id}
       limit 1`);
    if (repeated.rows.length > 0) return { kind: 'loop', reason: 'cycle' };
  }

  if (parent.workflowRunId) {
    const [run] = await tx
      .select()
      .from(workflowRuns)
      .where(eq(workflowRuns.id, parent.workflowRunId));
    if (!run || run.status === 'CANCELLED') return { kind: 'cancelled' };
    if (run.spentMicros > 0n && run.spentMicros >= run.budgetMicros) {
      return { kind: 'budget_exhausted' };
    }
    const count = await tx.$count(tasks, eq(tasks.workflowRunId, parent.workflowRunId));
    if (count >= run.maxTasks) return { kind: 'loop', reason: 'task_limit' };
  } else {
    const count = await tx.$count(tasks, eq(tasks.rootTaskId, parent.rootTaskId));
    if (count >= MAX_CHAIN_TASKS) return { kind: 'loop', reason: 'task_limit' };
  }

  if (!(await isEnabled(tx, agentKey))) return { kind: 'target_disabled' };

  return { kind: 'allowed' };
}
