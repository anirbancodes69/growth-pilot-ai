import type { UsageQuery, UsageResponse } from '@growthpilot/contracts';
import { schema, withTenant, type Database } from '@growthpilot/db';
import { ValidationError, type Clock } from '@growthpilot/shared';
import { and, asc, gte, lt, sql, type SQL } from 'drizzle-orm';

const { usageRecords } = schema;

const DAY_MS = 24 * 60 * 60 * 1_000;
const DEFAULT_DAYS = 30;
const MAX_DAYS = 366;

const GROUPS: Readonly<Record<UsageQuery['groupBy'], SQL<string>>> = {
  agent: sql<string>`${usageRecords.agentKey}`,
  model: sql<string>`${usageRecords.resource}`,
  day: sql<string>`to_char(${usageRecords.occurredAt} at time zone 'UTC', 'YYYY-MM-DD')`,
  workflow_run: sql<string>`coalesce(${usageRecords.workflowRunId}::text, 'none')`,
};

const tokens = (unit: string) =>
  sql<number>`coalesce(sum(${usageRecords.quantity}) filter (where ${usageRecords.unit} = ${unit}), 0)::float8`;

const columns = {
  costMicros: sql<string>`coalesce(sum(${usageRecords.costMicros}), 0)::text`,
  inputTokens: tokens('input_token'),
  outputTokens: tokens('output_token'),
  cacheReadTokens: tokens('cache_read_token'),
  cacheWriteTokens: tokens('cache_write_token'),
  estimated: sql<boolean>`coalesce(bool_or(${usageRecords.priceSource} = 'ESTIMATED'), false)`,
};

/** Spend and tokens of one tenant over a period (FR-USE-1). */
export function summarizeUsage(
  database: Database,
  tenantId: string,
  query: UsageQuery,
  clock: Clock,
): Promise<UsageResponse> {
  const to = query.to ? new Date(query.to) : new Date(clock());
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - DEFAULT_DAYS * DAY_MS);
  const span = to.getTime() - from.getTime();
  if (span <= 0 || span > MAX_DAYS * DAY_MS) {
    throw new ValidationError('Request validation failed', {
      details: {
        errors: [
          { path: 'from', message: `Must precede "to" by at most ${String(MAX_DAYS)} days` },
        ],
      },
    });
  }
  const period = and(gte(usageRecords.occurredAt, from), lt(usageRecords.occurredAt, to));
  return withTenant(database.db, tenantId, async (tx) => {
    // Grouped by position: the expression carries bound parameters.
    const data = await tx
      .select({ key: GROUPS[query.groupBy], ...columns })
      .from(usageRecords)
      .where(period)
      .groupBy(sql`1`)
      .orderBy(asc(sql`1`));
    const [total] = await tx.select(columns).from(usageRecords).where(period);
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      groupBy: query.groupBy,
      data,
      total: total ?? {
        costMicros: '0',
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimated: false,
      },
    };
  });
}
