import type {
  AgentResponse,
  AgentVersionResponse,
  UpdateAgentConfigRequest,
} from '@growthpilot/contracts';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import { NotFoundError, ValidationError } from '@growthpilot/shared';
import { and, eq, sql } from 'drizzle-orm';

const { agents, agentVersions, tenantAgentConfigs } = schema;

interface VersionConfig {
  readonly capabilities: string[];
  readonly tools: { key: string; actionClass: AgentResponse['tools'][number]['actionClass'] }[];
}

/** Newest semantic version first. */
const newestFirst = sql`string_to_array(${agentVersions.version}, '.')::int[] desc`;

async function describe(
  tx: TenantTransaction,
  tenantId: string,
  agent: typeof agents.$inferSelect,
): Promise<AgentResponse> {
  const [current] = await tx
    .select()
    .from(agentVersions)
    .where(eq(agentVersions.agentKey, agent.key))
    .orderBy(newestFirst)
    .limit(1);
  if (!current) throw new NotFoundError('Agent has no registered version');
  const [config] = await tx
    .select()
    .from(tenantAgentConfigs)
    .where(
      and(eq(tenantAgentConfigs.tenantId, tenantId), eq(tenantAgentConfigs.agentKey, agent.key)),
    );
  const version = current.config as VersionConfig;
  return {
    key: agent.key,
    type: agent.type,
    name: agent.name,
    description: agent.description,
    status: agent.status,
    currentVersion: current.version,
    capabilities: version.capabilities,
    tools: version.tools.map(({ key, actionClass }) => ({ key, actionClass })),
    config: {
      enabled: config?.enabled ?? true,
      autonomyLevel: config?.autonomyLevel ?? null,
      dailyBudgetMicros: config?.dailyBudgetMicros?.toString() ?? null,
      disabledTools: config?.toolOverrides.disabled ?? [],
      pinnedVersion: config?.pinnedVersion ?? null,
      pausedAt: config?.pausedAt?.toISOString() ?? null,
      pausedReason: config?.pausedReason ?? null,
    },
  };
}

export function listAgents(database: Database, tenantId: string): Promise<AgentResponse[]> {
  return withTenant(database.db, tenantId, async (tx) => {
    const rows = await tx.select().from(agents).orderBy(agents.key);
    const result: AgentResponse[] = [];
    // One connection per transaction: query sequentially.
    for (const row of rows) result.push(await describe(tx, tenantId, row));
    return result;
  });
}

async function findAgent(tx: TenantTransaction, key: string) {
  const [agent] = await tx.select().from(agents).where(eq(agents.key, key));
  if (!agent) throw new NotFoundError('Agent not found');
  return agent;
}

export function getAgent(
  database: Database,
  tenantId: string,
  key: string,
): Promise<AgentResponse> {
  return withTenant(database.db, tenantId, async (tx) =>
    describe(tx, tenantId, await findAgent(tx, key)),
  );
}

export function listAgentVersions(
  database: Database,
  tenantId: string,
  key: string,
): Promise<AgentVersionResponse[]> {
  return withTenant(database.db, tenantId, async (tx) => {
    await findAgent(tx, key);
    const rows = await tx
      .select()
      .from(agentVersions)
      .where(eq(agentVersions.agentKey, key))
      .orderBy(newestFirst);
    return rows.map((row) => ({
      version: row.version,
      instructionsHash: row.instructionsHash,
      createdAt: row.createdAt.toISOString(),
    }));
  });
}

/** A tenant's settings can only restrict an agent, never grant it more than its definition. */
export function updateAgentConfig(
  database: Database,
  tenantId: string,
  key: string,
  change: UpdateAgentConfigRequest,
  actor: { userId: string; ip: string },
): Promise<AgentResponse> {
  return withTenant(database.db, tenantId, async (tx) => {
    const agent = await findAgent(tx, key);
    const before = await describe(tx, tenantId, agent);

    const unknown = change.disabledTools?.filter(
      (tool) => !before.tools.some((candidate) => candidate.key === tool),
    );
    if (unknown?.length) {
      throw new ValidationError('Request validation failed', {
        details: {
          errors: [{ path: 'disabledTools', message: 'Contains tools this agent does not have' }],
        },
      });
    }
    if (change.pinnedVersion) {
      const [version] = await tx
        .select({ id: agentVersions.id })
        .from(agentVersions)
        .where(
          and(eq(agentVersions.agentKey, key), eq(agentVersions.version, change.pinnedVersion)),
        );
      if (!version) {
        throw new ValidationError('Request validation failed', {
          details: { errors: [{ path: 'pinnedVersion', message: 'No such version' }] },
        });
      }
    }

    const { enabled, autonomyLevel, dailyBudgetMicros, disabledTools, pinnedVersion } = change;
    const values = {
      ...(change.paused === undefined
        ? {}
        : change.paused
          ? { pausedAt: new Date(), pausedReason: 'Paused by a person' }
          : { pausedAt: null, pausedReason: null, resumedAt: new Date() }),
      ...(enabled === undefined ? {} : { enabled }),
      ...(autonomyLevel === undefined ? {} : { autonomyLevel }),
      ...(dailyBudgetMicros === undefined
        ? {}
        : { dailyBudgetMicros: dailyBudgetMicros === null ? null : BigInt(dailyBudgetMicros) }),
      ...(disabledTools === undefined
        ? {}
        : { toolOverrides: { disabled: [...new Set(disabledTools)].sort() } }),
      ...(pinnedVersion === undefined ? {} : { pinnedVersion }),
    };
    await tx
      .insert(tenantAgentConfigs)
      .values({ tenantId, agentKey: key, ...values })
      .onConflictDoUpdate({
        target: [tenantAgentConfigs.tenantId, tenantAgentConfigs.agentKey],
        set: { ...values, updatedAt: new Date() },
      });
    await recordAudit(tx, {
      tenantId,
      actorKind: 'user',
      actorId: actor.userId,
      action: 'agent.config_updated',
      targetRef: { type: 'agent', key },
      metadata: { changes: change },
      ip: actor.ip,
    });
    return describe(tx, tenantId, agent);
  });
}
