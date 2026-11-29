// Agent health from the system of record (docs/OBSERVABILITY.md §4, §5). Every
// number is one tenant's own, read under row-level security.
import type {
  AgentHealthResponse,
  Alert,
  MonitoringQuery,
  QueueHealthResponse,
} from '@growthpilot/contracts';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import type { Clock } from '@growthpilot/shared';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';

import type { Maintenance } from './maintenance.js';

const { tenantAgentConfigs, agentExecutions, tasks } = schema;

/** Alert thresholds (docs/OBSERVABILITY.md §5). */
export const ALERT_THRESHOLDS = {
  failureRate: { windowMinutes: 30, minExecutions: 5, above: 0.2 },
  deadLetters: { windowMinutes: 60, atLeast: 3 },
  queueAgeMinutes: 15,
  abandoned: { windowMinutes: 15, above: 5 },
  outboxLagMinutes: 2,
  approvalAgeHours: 24,
} as const;

const FAILED = sql`(e.status in ('FAILED', 'TIMED_OUT')
  or (e.status = 'ABANDONED' and e.error is not null))`;
/** Finished attempts that say something about health: not cancelled or paused. */
const JUDGED = sql`(e.status = 'SUCCEEDED' or ${FAILED})`;

const minutesAgo = (minutes: number) => sql`now() - ${minutes} * interval '1 minute'`;

type Row = Record<string, unknown>;
const query = async <T extends Row>(tx: TenantTransaction, statement: ReturnType<typeof sql>) =>
  (await tx.execute<T>(statement)).rows as T[];

const optional = (value: unknown): number | null => (value === null ? null : Number(value));

async function alerts(tx: TenantTransaction): Promise<Alert[]> {
  const { failureRate, deadLetters, queueAgeMinutes, abandoned, outboxLagMinutes } =
    ALERT_THRESHOLDS;
  const found: Alert[] = [];
  const add = (rule: Alert['rule'], agentKey: string | null, message: string) =>
    found.push({ rule, agentKey, message });

  const rates = await query<{ agent_key: string; finished: number; failed: number }>(
    tx,
    sql`select t.agent_key, count(*)::int as finished,
               count(*) filter (where ${FAILED})::int as failed
          from agent_executions e join tasks t on t.id = e.task_id
         where ${JUDGED} and e.finished_at >= ${minutesAgo(failureRate.windowMinutes)}
         group by t.agent_key order by t.agent_key`,
  );
  for (const row of rates) {
    if (
      row.finished >= failureRate.minExecutions &&
      row.failed / row.finished > failureRate.above
    ) {
      add(
        'failure_rate',
        row.agent_key,
        `${String(row.failed)} of ${String(row.finished)} recent executions failed`,
      );
    }
  }
  const dead = await query<{ agent_key: string; total: number }>(
    tx,
    sql`select agent_key, count(*)::int as total from tasks
         where status = 'DEAD_LETTERED' and updated_at >= ${minutesAgo(deadLetters.windowMinutes)}
         group by agent_key having count(*) >= ${deadLetters.atLeast} order by agent_key`,
  );
  for (const row of dead) {
    add('dead_letters', row.agent_key, `${String(row.total)} tasks were dead-lettered recently`);
  }
  const waiting = await query<{ agent_key: string }>(
    tx,
    sql`select distinct agent_key from tasks
         where status = 'QUEUED' and updated_at < ${minutesAgo(queueAgeMinutes)} order by 1`,
  );
  for (const row of waiting) {
    add(
      'queue_age',
      row.agent_key,
      `Tasks have been queued for over ${String(queueAgeMinutes)} minutes`,
    );
  }
  const [counts] = await query<{ abandoned: number; unpublished: number; approvals: number }>(
    tx,
    sql`select
      (select count(*)::int from agent_executions e
        where e.status = 'ABANDONED' and e.error is not null
          and e.finished_at >= ${minutesAgo(abandoned.windowMinutes)}) as abandoned,
      (select count(*)::int from events
        where published_at is null and occurred_at < ${minutesAgo(outboxLagMinutes)}) as unpublished,
      (select count(*)::int from approvals
        where status = 'PENDING'
          and requested_at < ${minutesAgo(ALERT_THRESHOLDS.approvalAgeHours * 60)}) as approvals`,
  );
  if (counts && counts.abandoned > abandoned.above) {
    add('abandoned_executions', null, 'Many executions were interrupted: workers may be crashing');
  }
  if (counts && counts.unpublished > 0) {
    add('outbox_lag', null, 'Events are waiting to be published: check the scheduler');
  }
  if (counts && counts.approvals > 0) {
    add('approval_backlog', null, `${String(counts.approvals)} approvals have waited over a day`);
  }
  return found;
}

export function agentHealth(
  database: Database,
  tenantId: string,
  { windowMinutes }: MonitoringQuery,
  clock: Clock,
): Promise<AgentHealthResponse> {
  const since = minutesAgo(windowMinutes);
  return withTenant(database.db, tenantId, async (tx) => {
    const keys = await query<{ key: string }>(tx, sql`select key from agents order by key`);
    const statuses = await query<{ agent_key: string; status: string; total: number }>(
      tx,
      sql`select agent_key, status, count(*)::int as total from tasks
           where created_at >= ${since} group by agent_key, status order by status`,
    );
    const executions = await query<Row & { agent_key: string }>(
      tx,
      sql`select t.agent_key,
        count(*) filter (where ${JUDGED})::int as finished,
        count(*) filter (where e.status = 'SUCCEEDED')::int as succeeded,
        count(*) filter (where ${FAILED})::int as failed,
        count(*) filter (where e.attempt > 1)::int as retries,
        percentile_cont(0.5) within group
          (order by extract(epoch from e.finished_at - e.started_at) * 1000)
          filter (where ${JUDGED}) as p50,
        percentile_cont(0.95) within group
          (order by extract(epoch from e.finished_at - e.started_at) * 1000)
          filter (where ${JUDGED}) as p95,
        coalesce(sum(e.input_tokens), 0)::float8 as input,
        coalesce(sum(e.output_tokens), 0)::float8 as output,
        coalesce(sum(e.cache_read_tokens), 0)::float8 as cache_read,
        coalesce(sum(e.cost_micros), 0)::text as cost
        from agent_executions e join tasks t on t.id = e.task_id
        where e.started_at >= ${since} group by t.agent_key`,
    );
    const denials = await query<{ agent_key: string; reason_code: string; total: number }>(
      tx,
      sql`select split_part(subject_id, '@', 1) as agent_key, reason_code, count(*)::int as total
            from policy_decisions
           where decision = 'DENY' and subject_kind = 'agent' and created_at >= ${since}
           group by 1, 2 order by 2`,
    );
    const approvals = await query<{ agent_key: string; pending: number; wait: number | null }>(
      tx,
      sql`select t.agent_key,
          count(*) filter (where a.status = 'PENDING')::int as pending,
          avg(extract(epoch from a.resolved_at - a.requested_at))
            filter (where a.status in ('APPROVED', 'REJECTED') and a.resolved_at >= ${since})::float8
            as wait
          from approvals a join tasks t on t.id = a.task_id group by t.agent_key`,
    );
    const workflows = await query<{ kind: string; finished: number; p50: number | null }>(
      tx,
      sql`select kind, count(*)::int as finished,
          percentile_cont(0.5) within group
            (order by extract(epoch from updated_at - created_at) * 1000) as p50
          from workflow_runs
         where status in ('SUCCEEDED', 'FAILED') and updated_at >= ${since}
         group by kind order by kind`,
    );
    const configs = await tx.select().from(tenantAgentConfigs);

    return {
      generatedAt: new Date(clock()).toISOString(),
      windowMinutes,
      agents: keys.map(({ key }) => {
        const config = configs.find((candidate) => candidate.agentKey === key);
        const own = executions.find((row) => row.agent_key === key);
        const approval = approvals.find((row) => row.agent_key === key);
        const finished = Number(own?.['finished'] ?? 0);
        const failed = Number(own?.['failed'] ?? 0);
        return {
          agentKey: key,
          pausedAt: config?.pausedAt?.toISOString() ?? null,
          pausedReason: config?.pausedReason ?? null,
          tasks: statuses
            .filter((row) => row.agent_key === key)
            .map((row) => ({ status: row.status, count: row.total })),
          executions: {
            finished,
            succeeded: Number(own?.['succeeded'] ?? 0),
            failed,
            failureRate: finished === 0 ? null : failed / finished,
            p50Ms: optional(own?.['p50'] ?? null),
            p95Ms: optional(own?.['p95'] ?? null),
            retries: Number(own?.['retries'] ?? 0),
            inputTokens: Number(own?.['input'] ?? 0),
            outputTokens: Number(own?.['output'] ?? 0),
            cacheReadTokens: Number(own?.['cache_read'] ?? 0),
            costMicros: typeof own?.['cost'] === 'string' ? own['cost'] : '0',
          },
          policyDenials: denials
            .filter((row) => row.agent_key === key)
            .map((row) => ({ reasonCode: row.reason_code, count: row.total })),
          approvals: {
            pending: approval?.pending ?? 0,
            meanWaitSeconds: approval?.wait ?? null,
          },
        };
      }),
      workflows: workflows.map((row) => ({
        kind: row.kind,
        finished: row.finished,
        p50Ms: optional(row.p50),
      })),
      alerts: await alerts(tx),
    };
  });
}

/**
 * This tenant's waiting work, read from PostgreSQL. Queue depths in Redis span
 * every tenant, so they are not shown to one.
 */
export function queueHealth(
  database: Database,
  tenantId: string,
  clock: Clock,
): Promise<QueueHealthResponse> {
  return withTenant(database.db, tenantId, async (tx) => {
    const queues = await query<Row & { agent_key: string }>(
      tx,
      sql`select a.key as agent_key,
        count(*) filter (where t.status = 'QUEUED')::int as queued,
        count(*) filter (where t.status = 'RUNNING')::int as running,
        count(*) filter (where t.status = 'RETRY_SCHEDULED')::int as retry,
        count(*) filter (where t.status = 'WAITING_APPROVAL')::int as approval,
        count(*) filter (where t.status = 'DEAD_LETTERED')::int as dead,
        extract(epoch from now() - min(t.updated_at) filter (where t.status = 'QUEUED'))::float8
          as oldest
        from agents a left join tasks t on t.agent_key = a.key
        group by a.key order by a.key`,
    );
    const [events] = await query<{ unpublished: number; oldest: number | null }>(
      tx,
      sql`select count(*)::int as unpublished,
          extract(epoch from now() - min(occurred_at))::float8 as oldest
          from events where published_at is null`,
    );
    return {
      generatedAt: new Date(clock()).toISOString(),
      queues: queues.map((row) => ({
        agentKey: row.agent_key,
        queued: Number(row['queued']),
        running: Number(row['running']),
        retryScheduled: Number(row['retry']),
        waitingApproval: Number(row['approval']),
        deadLettered: Number(row['dead']),
        oldestQueuedSeconds: optional(row['oldest']),
      })),
      events: {
        unpublished: events?.unpublished ?? 0,
        oldestUnpublishedSeconds: optional(events?.oldest ?? null),
      },
    };
  });
}

/**
 * Pauses, per tenant, an agent whose recent executions mostly fail. Only a person
 * resumes it, and failures before that no longer count.
 */
export async function pauseFailingAgents(maintenance: Maintenance): Promise<number> {
  const { windowMinutes, minExecutions, above } = ALERT_THRESHOLDS.failureRate;
  // Candidates only; the system role cannot read what failed or why.
  const candidates = await maintenance.discovery.db
    .select({ tenantId: tasks.tenantId, agentKey: tasks.agentKey })
    .from(agentExecutions)
    .innerJoin(
      tasks,
      and(eq(tasks.tenantId, agentExecutions.tenantId), eq(tasks.id, agentExecutions.taskId)),
    )
    .where(
      and(
        inArray(agentExecutions.status, ['FAILED', 'TIMED_OUT', 'ABANDONED']),
        gte(agentExecutions.finishedAt, minutesAgo(windowMinutes)),
      ),
    )
    .groupBy(tasks.tenantId, tasks.agentKey)
    .having(sql`count(*) >= ${Math.floor(minExecutions * above) + 1}`);

  let paused = 0;
  for (const { tenantId, agentKey } of candidates) {
    try {
      const didPause = await withTenant(maintenance.database.db, tenantId, async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`pause:${tenantId}:${agentKey}`}))`,
        );
        const [config] = await tx
          .select()
          .from(tenantAgentConfigs)
          .where(eq(tenantAgentConfigs.agentKey, agentKey));
        if (config?.pausedAt || config?.enabled === false) return false;
        const resumed = config?.resumedAt?.toISOString() ?? '-infinity';
        const [stats] = await query<{ finished: number; failed: number }>(
          tx,
          sql`select count(*)::int as finished,
                     count(*) filter (where ${FAILED})::int as failed
                from agent_executions e join tasks t on t.id = e.task_id
               where t.agent_key = ${agentKey} and ${JUDGED}
                 and e.finished_at >= greatest(${minutesAgo(windowMinutes)}, ${resumed}::timestamptz)`,
        );
        if (!stats || stats.finished < minExecutions || stats.failed / stats.finished <= above) {
          return false;
        }
        const change = {
          pausedAt: new Date(),
          pausedReason: `Paused automatically: ${String(stats.failed)} of ${String(stats.finished)} recent executions failed`,
          updatedAt: new Date(),
        };
        await tx
          .insert(tenantAgentConfigs)
          .values({ tenantId, agentKey, ...change })
          .onConflictDoUpdate({
            target: [tenantAgentConfigs.tenantId, tenantAgentConfigs.agentKey],
            set: change,
          });
        await recordAudit(tx, {
          tenantId,
          actorKind: 'system',
          actorId: 'alerts',
          action: 'agent.paused',
          targetRef: { type: 'agent', key: agentKey },
          metadata: { finished: stats.finished, failed: stats.failed },
        });
        return true;
      });
      if (didPause) {
        paused += 1;
        maintenance.logger.warn({ tenantId, agentKey }, 'agent paused after repeated failures');
      }
    } catch (error) {
      maintenance.logger.error({ err: error, tenantId, agentKey }, 'could not evaluate agent');
    }
  }
  return paused;
}
