// Spending limits (docs/COST_MODEL.md §5): before a model call, money is reserved
// against every budget that applies; afterwards the real cost is recorded and the
// reservation released. A call that does not fit is never made.
import type {
  AssistantTurn,
  Attempt,
  CompletionRequest,
  LlmProvider,
} from '@growthpilot/agent-sdk';
import type { BUDGET_SCOPES } from '@growthpilot/contracts';
import { schema, withTenant, type Database, type TenantTransaction } from '@growthpilot/db';
import { BudgetExhaustedError, ConflictError, uuidv7, type Logger } from '@growthpilot/shared';
import { and, eq, gt, gte, lte, sql, type SQL } from 'drizzle-orm';

import { appendEvent } from './events.js';
import { costOf, hasPrice, worstCaseCost, type PriceBook } from './pricing.js';
import { withSpan } from './tracing.js';

const {
  tenants,
  tenantAgentConfigs,
  workflowRuns,
  agentExecutions,
  usageRecords,
  budgetReservations,
} = schema;

export interface MeterScope {
  readonly tenantId: string;
  readonly taskId: string;
  readonly rootTaskId: string;
  readonly executionId: string;
  readonly workflowRunId: string | null;
  readonly agentKey: string;
  /** The agent's own ceiling for one execution. */
  readonly executionLimitMicros: bigint;
  /** How long one execution may run; a reservation outlives it by a margin. */
  readonly executionTimeoutMs: number;
}

type Scope = (typeof BUDGET_SCOPES)[number];

interface Budget {
  readonly scope: Scope | 'execution';
  readonly limitMicros: bigint;
  /** Recorded costs. */
  readonly spentMicros: bigint;
  /** Set aside for calls in progress. */
  readonly reservedMicros: bigint;
}

export interface MeterDependencies {
  readonly database: Database;
  readonly prices: PriceBook;
  readonly logger: Logger;
}

const RESERVATION_MARGIN_MS = 60_000;
/** Instructions the API adds for tool use, which the request does not show. */
const HIDDEN_PROMPT_TOKENS = 500;
const THRESHOLDS = [80, 100] as const;

/** An upper estimate: English averages about four characters to a token. */
export function estimateInputTokens(request: CompletionRequest): number {
  const { system, tools, turns, outputSchema } = request;
  const characters = JSON.stringify({ system, tools, turns, outputSchema }).length;
  return Math.ceil(characters / 3) + HIDDEN_PROMPT_TOKENS;
}

const amount = (column: SQL) => sql<string>`coalesce(sum(${column}), 0)::text`;

export class Meter {
  constructor(private readonly dependencies: MeterDependencies) {}

  /** Wraps a provider so that every call it makes is limited and recorded. */
  wrap(llm: LlmProvider, scope: MeterScope): LlmProvider {
    return {
      name: llm.name,
      complete: (request, signal): Promise<AssistantTurn> =>
        withSpan(
          'llm.call',
          { attributes: { 'gen_ai.request.model': request.model, 'gen_ai.system': llm.name } },
          async (span) => {
            const reservationId = await this.reserve(scope, request);
            let turn: AssistantTurn;
            try {
              turn = await llm.complete(request, signal);
            } catch (error) {
              await this.release(scope, reservationId).catch((releaseError: unknown) => {
                // It expires by itself.
                this.dependencies.logger.warn(
                  { err: releaseError },
                  'could not release reservation',
                );
              });
              throw error;
            }
            const attempts = turn.billing ?? [{ model: turn.model, usage: turn.usage }];
            const cost = await this.commit(scope, reservationId, llm.name, attempts);
            span.setAttributes({
              'gen_ai.response.model': turn.model,
              'gen_ai.usage.input_tokens': turn.usage.inputTokens,
              'gen_ai.usage.output_tokens': turn.usage.outputTokens,
              'growthpilot.cache_read_tokens': turn.usage.cacheReadTokens,
              'growthpilot.cost_micros': Number(cost),
              'growthpilot.stop_reason': turn.stopReason,
            });
            return turn;
          },
        ),
    };
  }

  /** One writer per tenant at a time, so that limits are exact. */
  private async lock(tx: TenantTransaction, tenantId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`budget:${tenantId}`}))`);
  }

  private async reserve(scope: MeterScope, request: CompletionRequest): Promise<string> {
    const { database, prices } = this.dependencies;
    // Without a price no limit could be enforced.
    if (!hasPrice(prices, request.model)) {
      throw new ConflictError(`No price is configured for model ${request.model}`);
    }
    const needed = worstCaseCost(prices, request.model, {
      inputTokens: estimateInputTokens(request),
      maxOutputTokens: request.maxTokens,
    });
    const id = uuidv7();
    await withTenant(database.db, scope.tenantId, async (tx) => {
      await this.lock(tx, scope.tenantId);
      await tx.delete(budgetReservations).where(lte(budgetReservations.expiresAt, sql`now()`));
      for (const budget of await this.budgets(tx, scope)) {
        const left = budget.limitMicros - budget.spentMicros - budget.reservedMicros;
        if (needed > left) {
          throw new BudgetExhaustedError(
            `The ${budget.scope.replaceAll('_', ' ')} budget cannot cover the next model call`,
            { details: { scope: budget.scope } },
          );
        }
      }
      await tx.insert(budgetReservations).values({
        id,
        tenantId: scope.tenantId,
        executionId: scope.executionId,
        workflowRunId: scope.workflowRunId,
        agentKey: scope.agentKey,
        amountMicros: needed,
        expiresAt: sql`now() + ${scope.executionTimeoutMs + RESERVATION_MARGIN_MS} * interval '1 millisecond'`,
      });
    });
    return id;
  }

  private release(scope: MeterScope, reservationId: string): Promise<unknown> {
    return withTenant(this.dependencies.database.db, scope.tenantId, (tx) =>
      tx.delete(budgetReservations).where(eq(budgetReservations.id, reservationId)),
    );
  }

  /** Records what a call cost. Not conditional on the lease: the money is spent. */
  private commit(
    scope: MeterScope,
    reservationId: string,
    provider: string,
    attempts: readonly Attempt[],
  ): Promise<bigint> {
    const { database, prices } = this.dependencies;
    return withTenant(database.db, scope.tenantId, async (tx) => {
      await this.lock(tx, scope.tenantId);
      await tx.delete(budgetReservations).where(eq(budgetReservations.id, reservationId));
      const before = await this.budgets(tx, scope);

      let total = 0n;
      for (const { model, usage } of attempts) {
        const cost = costOf(prices, model, usage);
        total += cost.totalMicros;
        if (cost.lines.length === 0) continue;
        await tx.insert(usageRecords).values(
          cost.lines.map((line) => ({
            id: uuidv7(),
            tenantId: scope.tenantId,
            executionId: scope.executionId,
            workflowRunId: scope.workflowRunId,
            agentKey: scope.agentKey,
            provider,
            resource: model,
            unit: line.unit,
            quantity: line.quantity,
            pricePerMillionMicros: line.pricePerMillionMicros,
            costMicros: line.costMicros,
            priceSource: cost.source,
          })),
        );
      }
      if (total === 0n) return total;
      await tx
        .update(agentExecutions)
        .set({ costMicros: sql`${agentExecutions.costMicros} + ${total}` })
        .where(eq(agentExecutions.id, scope.executionId));
      if (scope.workflowRunId) {
        await tx
          .update(workflowRuns)
          .set({
            spentMicros: sql`${workflowRuns.spentMicros} + ${total}`,
            updatedAt: new Date(),
          })
          .where(eq(workflowRuns.id, scope.workflowRunId));
      }
      await this.announce(tx, scope, before, total);
      return total;
    });
  }

  /** Publishes each threshold this cost carried a budget across. */
  private async announce(
    tx: TenantTransaction,
    scope: MeterScope,
    before: readonly Budget[],
    cost: bigint,
  ): Promise<void> {
    for (const budget of before) {
      if (budget.scope === 'execution') continue;
      const spent = budget.spentMicros + cost;
      for (const percent of THRESHOLDS) {
        const mark = (budget.limitMicros * BigInt(percent)) / 100n;
        if (budget.spentMicros >= mark || spent < mark) continue;
        await appendEvent(tx, {
          tenantId: scope.tenantId,
          producer: { source: { kind: 'system' }, emits: ['BUDGET_THRESHOLD_REACHED'] },
          draft: {
            eventType: 'BUDGET_THRESHOLD_REACHED',
            schemaVersion: 1,
            entityRefs: [{ type: 'task', id: scope.taskId }],
            payload: {
              scope: budget.scope,
              thresholdPercent: percent,
              limitMicros: budget.limitMicros.toString(),
              spentMicros: spent.toString(),
              workflowRunId: budget.scope === 'workflow_run' ? scope.workflowRunId : null,
              agentKey: budget.scope === 'agent_day' ? scope.agentKey : null,
            },
          },
          correlationId: scope.workflowRunId ?? scope.rootTaskId,
          causationId: scope.taskId,
        });
        this.dependencies.logger.warn(
          { tenantId: scope.tenantId, scope: budget.scope, percent },
          'budget threshold reached',
        );
      }
    }
  }

  /** Every budget that applies to this execution, with its current use. */
  private async budgets(tx: TenantTransaction, scope: MeterScope): Promise<Budget[]> {
    const reserved = async (where: SQL | undefined) => {
      const [row] = await tx
        .select({ total: amount(sql`${budgetReservations.amountMicros}`) })
        .from(budgetReservations)
        .where(and(gt(budgetReservations.expiresAt, sql`now()`), where));
      return BigInt(row?.total ?? '0');
    };
    const recorded = async (where: SQL | undefined) => {
      const [row] = await tx
        .select({ total: amount(sql`${usageRecords.costMicros}`) })
        .from(usageRecords)
        .where(where);
      return BigInt(row?.total ?? '0');
    };
    // Calendar periods in UTC.
    const since = (unit: 'day' | 'month') =>
      gte(usageRecords.occurredAt, sql`date_trunc(${unit}, now(), 'UTC')`);

    const [execution] = await tx
      .select({ cost: agentExecutions.costMicros })
      .from(agentExecutions)
      .where(eq(agentExecutions.id, scope.executionId));
    const budgets: Budget[] = [
      {
        scope: 'execution',
        limitMicros: scope.executionLimitMicros,
        spentMicros: execution?.cost ?? 0n,
        reservedMicros: await reserved(eq(budgetReservations.executionId, scope.executionId)),
      },
    ];
    if (scope.workflowRunId) {
      const [run] = await tx
        .select()
        .from(workflowRuns)
        .where(eq(workflowRuns.id, scope.workflowRunId));
      if (run) {
        budgets.push({
          scope: 'workflow_run',
          limitMicros: run.budgetMicros,
          spentMicros: run.spentMicros,
          reservedMicros: await reserved(eq(budgetReservations.workflowRunId, scope.workflowRunId)),
        });
      }
    }
    const [config] = await tx
      .select({ limit: tenantAgentConfigs.dailyBudgetMicros })
      .from(tenantAgentConfigs)
      .where(eq(tenantAgentConfigs.agentKey, scope.agentKey));
    if (config?.limit !== undefined && config.limit !== null) {
      budgets.push({
        scope: 'agent_day',
        limitMicros: config.limit,
        spentMicros: await recorded(and(eq(usageRecords.agentKey, scope.agentKey), since('day'))),
        reservedMicros: await reserved(eq(budgetReservations.agentKey, scope.agentKey)),
      });
    }
    const [tenant] = await tx
      .select({ limit: tenants.monthlyBudgetMicros })
      .from(tenants)
      .where(eq(tenants.id, scope.tenantId));
    if (tenant?.limit !== undefined && tenant.limit !== null) {
      budgets.push({
        scope: 'tenant_month',
        limitMicros: tenant.limit,
        spentMicros: await recorded(since('month')),
        reservedMicros: await reserved(undefined),
      });
    }
    return budgets;
  }
}
