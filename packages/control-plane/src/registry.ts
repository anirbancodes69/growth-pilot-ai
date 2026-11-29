import { createHash } from 'node:crypto';

import { agentManifest, type AgentDefinition, type AgentManifest } from '@growthpilot/agent-sdk';
import { schema, type Database } from '@growthpilot/db';
import { InternalError, uuidv7 } from '@growthpilot/shared';
import { and, eq, sql } from 'drizzle-orm';

const { agents, agentVersions } = schema;

/** The code and the registry disagree about what a version means. */
export class AgentVersionConflictError extends InternalError {
  constructor(key: string, version: string) {
    super(
      `Agent ${key}@${version} is already registered with different behaviour. Increase its version.`,
    );
  }
}

export const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');

/** JSON with object keys sorted, so stored and generated manifests compare reliably. */
export function canonicalJson(value: unknown): string {
  const sort = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sort);
    if (item === null || typeof item !== 'object') return item;
    return Object.fromEntries(
      Object.entries(item)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, child]) => [key, sort(child)]),
    );
  };
  // The round trip drops values JSON cannot hold, exactly as storage does.
  return JSON.stringify(sort(JSON.parse(JSON.stringify(value)) as unknown));
}

/**
 * Records the agents this build can run (docs/AGENT_ARCHITECTURE.md §2). Safe to
 * run from several processes at once. Versions are immutable: a changed
 * definition under an existing version number stops start-up.
 */
export async function syncAgentDefinitions(
  database: Database,
  definitions: readonly AgentDefinition[],
): Promise<void> {
  await database.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('growthpilot:agent-registry'))`);
    for (const agent of definitions) {
      const manifest: AgentManifest = agentManifest(agent);
      const identity = { type: agent.type, name: agent.name, description: agent.description };
      await tx
        .insert(agents)
        .values({ key: agent.key, ...identity })
        .onConflictDoUpdate({ target: agents.key, set: { ...identity, updatedAt: new Date() } });

      const [existing] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(eq(agentVersions.agentKey, agent.key), eq(agentVersions.version, agent.version)),
        );
      if (!existing) {
        await tx.insert(agentVersions).values({
          id: uuidv7(),
          agentKey: agent.key,
          version: agent.version,
          ...manifest,
        });
        continue;
      }
      const stored: AgentManifest = {
        instructionsHash: existing.instructionsHash,
        inputSchema: existing.inputSchema as AgentManifest['inputSchema'],
        outputSchema: existing.outputSchema as AgentManifest['outputSchema'],
        config: existing.config as AgentManifest['config'],
      };
      if (canonicalJson(stored) !== canonicalJson(manifest)) {
        throw new AgentVersionConflictError(agent.key, agent.version);
      }
    }
  });
}
