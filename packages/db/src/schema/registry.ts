import { AGENT_STATUSES, AGENT_TYPES } from '@growthpilot/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, oneOf, timestampColumn, updatedAt } from './columns.js';
import { tenants } from './identity.js';

// docs/DATABASE_DESIGN.md §4.2. `agents` and `agent_versions` describe the
// platform's production agents and are shared by all tenants.

export const agents = pgTable(
  'agents',
  {
    key: text('key').primaryKey(),
    type: text('type', { enum: AGENT_TYPES }).notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    status: text('status', { enum: AGENT_STATUSES }).notNull().default('ACTIVE'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('ck_agents_key', sql`${t.key} ~ '^[a-z][a-z0-9_]{1,63}$'`),
    check('ck_agents_type', oneOf(t.type, AGENT_TYPES)),
    check('ck_agents_status', oneOf(t.status, AGENT_STATUSES)),
  ],
);

/** Immutable: the application role may insert and read, never change or delete. */
export const agentVersions = pgTable(
  'agent_versions',
  {
    id: id(),
    agentKey: text('agent_key')
      .notNull()
      .references(() => agents.key),
    version: text('version').notNull(),
    instructionsHash: text('instructions_hash').notNull(),
    inputSchema: jsonb('input_schema').notNull(),
    outputSchema: jsonb('output_schema').notNull(),
    /** Tools, memory policy, limits, retry and model tier. */
    config: jsonb('config').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_agent_versions_key_version').on(t.agentKey, t.version),
    // Target of foreign keys that require a version to belong to its agent.
    unique('uq_agent_versions_key_id').on(t.agentKey, t.id),
    check('ck_agent_versions_semver', sql`${t.version} ~ '^[0-9]+\\.[0-9]+\\.[0-9]+$'`),
  ],
);

export const tenantAgentConfigs = pgTable(
  'tenant_agent_configs',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    agentKey: text('agent_key')
      .notNull()
      .references(() => agents.key),
    enabled: boolean('enabled').notNull().default(true),
    /** NULL inherits the tenant's level. */
    autonomyLevel: smallint('autonomy_level'),
    pinnedVersion: text('pinned_version'),
    dailyBudgetMicros: bigint('daily_budget_micros', { mode: 'bigint' }),
    /** Tool keys removed for this tenant; overrides can never add tools. */
    toolOverrides: jsonb('tool_overrides').$type<{ disabled?: string[] }>().notNull().default({}),
    /** Set while the agent takes no new work; its tasks wait. */
    pausedAt: timestampColumn('paused_at'),
    pausedReason: text('paused_reason'),
    /** Failures before this moment no longer count towards pausing it again. */
    resumedAt: timestampColumn('resumed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_tenant_agent_configs', columns: [t.tenantId, t.agentKey] }),
    foreignKey({
      name: 'fk_tenant_agent_configs_pinned_version',
      columns: [t.agentKey, t.pinnedVersion],
      foreignColumns: [agentVersions.agentKey, agentVersions.version],
    }),
    check('ck_tenant_agent_configs_autonomy', sql`${t.autonomyLevel} BETWEEN 1 AND 3`),
    check('ck_tenant_agent_configs_budget', sql`${t.dailyBudgetMicros} >= 0`),
  ],
);
