import {
  ACTION_CLASSES,
  ACTOR_KINDS,
  APPROVAL_STATUSES,
  ENTITY_TYPES,
  EVENT_CONSUMPTION_STATUSES,
  EXECUTION_STATUSES,
  EXECUTION_STEP_KINDS,
  POLICY_DECISIONS,
  PRICE_SOURCES,
  SCHEDULE_TARGET_KINDS,
  TASK_STATUSES,
  TOOL_CALL_STATUSES,
  USAGE_UNITS,
  WORKFLOW_RUN_STATUSES,
} from '@growthpilot/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, oneOf, timestampColumn, updatedAt } from './columns.js';
import { tenants, users } from './identity.js';
import { agents, agentVersions } from './registry.js';

// docs/DATABASE_DESIGN.md §4.3. Every foreign key between tenant tables carries
// tenant_id, so a row can never reference another tenant's row.

const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' });

const micros = (name: string) => bigint(name, { mode: 'bigint' });

export const workflowRuns = pgTable(
  'workflow_runs',
  {
    id: id(),
    tenantId: tenantId(),
    kind: text('kind').notNull(),
    status: text('status', { enum: WORKFLOW_RUN_STATUSES }).notNull().default('PENDING'),
    input: jsonb('input').notNull(),
    budgetMicros: micros('budget_micros').notNull(),
    spentMicros: micros('spent_micros')
      .notNull()
      .default(sql`0`),
    maxTasks: integer('max_tasks').notNull().default(500),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_workflow_runs_tenant_id').on(t.tenantId, t.id),
    check('ck_workflow_runs_status', oneOf(t.status, WORKFLOW_RUN_STATUSES)),
    check('ck_workflow_runs_amounts', sql`${t.budgetMicros} >= 0 AND ${t.spentMicros} >= 0`),
    check('ck_workflow_runs_max_tasks', sql`${t.maxTasks} > 0`),
  ],
);

export const tasks = pgTable(
  'tasks',
  {
    id: id(),
    tenantId: tenantId(),
    workflowRunId: uuid('workflow_run_id'),
    agentKey: text('agent_key')
      .notNull()
      .references(() => agents.key),
    /** Resolved when a worker claims the task. */
    agentVersionId: uuid('agent_version_id'),
    status: text('status', { enum: TASK_STATUSES }).notNull().default('PENDING'),
    input: jsonb('input').notNull(),
    output: jsonb('output'),
    priority: smallint('priority').notNull().default(0),
    dedupeKey: text('dedupe_key'),
    parentTaskId: uuid('parent_task_id'),
    rootTaskId: uuid('root_task_id').notNull(),
    depth: integer('depth').notNull().default(0),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull(),
    nextAttemptAt: timestampColumn('next_attempt_at'),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestampColumn('lease_expires_at'),
    /** When the task was last handed to its queue; the reconciler looks for old ones. */
    dispatchedAt: timestampColumn('dispatched_at'),
    cancelRequestedAt: timestampColumn('cancel_requested_at'),
    lastError: jsonb('last_error'),
    createdByKind: text('created_by_kind', { enum: ACTOR_KINDS }).notNull(),
    createdById: text('created_by_id'),
    /** What the task is about; the same agent never handles it twice in one chain. */
    primaryEntityType: text('primary_entity_type', { enum: ENTITY_TYPES }),
    primaryEntityId: uuid('primary_entity_id'),
    /** W3C trace context of whatever created the task. */
    traceContext: text('trace_context'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_tasks_tenant_id').on(t.tenantId, t.id),
    unique('uq_tasks_dedupe').on(t.tenantId, t.dedupeKey),
    foreignKey({
      name: 'fk_tasks_workflow_run',
      columns: [t.tenantId, t.workflowRunId],
      foreignColumns: [workflowRuns.tenantId, workflowRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_tasks_agent_version',
      columns: [t.agentKey, t.agentVersionId],
      foreignColumns: [agentVersions.agentKey, agentVersions.id],
    }),
    foreignKey({
      name: 'fk_tasks_parent',
      columns: [t.tenantId, t.parentTaskId],
      foreignColumns: [t.tenantId, t.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_tasks_root',
      columns: [t.tenantId, t.rootTaskId],
      foreignColumns: [t.tenantId, t.id],
    }).onDelete('cascade'),
    index('ix_tasks_status_next_attempt').on(t.status, t.nextAttemptAt),
    index('ix_tasks_expired_lease')
      .on(t.status, t.leaseExpiresAt)
      .where(sql`${t.status} = 'RUNNING'`),
    index('ix_tasks_tenant_run').on(t.tenantId, t.workflowRunId),
    index('ix_tasks_tenant_agent_status').on(t.tenantId, t.agentKey, t.status),
    index('ix_tasks_tenant_parent').on(t.tenantId, t.parentTaskId),
    index('ix_tasks_tenant_root').on(t.tenantId, t.rootTaskId),
    check('ck_tasks_status', oneOf(t.status, TASK_STATUSES)),
    check('ck_tasks_entity_type', oneOf(t.primaryEntityType, ENTITY_TYPES)),
    check(
      'ck_tasks_entity_complete',
      sql`(${t.primaryEntityType} IS NULL) = (${t.primaryEntityId} IS NULL)`,
    ),
    check('ck_tasks_created_by_kind', oneOf(t.createdByKind, ACTOR_KINDS)),
    check('ck_tasks_attempts', sql`${t.attemptCount} >= 0 AND ${t.maxAttempts} >= 1`),
    // A root task has depth 0 and is its own root; a child has a greater depth.
    check(
      'ck_tasks_lineage',
      sql`CASE WHEN ${t.parentTaskId} IS NULL THEN ${t.depth} = 0 AND ${t.rootTaskId} = ${t.id}
          ELSE ${t.depth} > 0 AND ${t.rootTaskId} <> ${t.id} END`,
    ),
    check(
      'ck_tasks_running_has_lease',
      sql`${t.status} <> 'RUNNING' OR (${t.leaseOwner} IS NOT NULL AND ${t.leaseExpiresAt} IS NOT NULL)`,
    ),
    check(
      'ck_tasks_retry_has_time',
      sql`${t.status} <> 'RETRY_SCHEDULED' OR ${t.nextAttemptAt} IS NOT NULL`,
    ),
  ],
);

export const agentExecutions = pgTable(
  'agent_executions',
  {
    id: id(),
    tenantId: tenantId(),
    taskId: uuid('task_id').notNull(),
    attempt: integer('attempt').notNull(),
    agentVersionId: uuid('agent_version_id')
      .notNull()
      .references(() => agentVersions.id),
    modelConfig: jsonb('model_config').notNull(),
    status: text('status', { enum: EXECUTION_STATUSES }).notNull().default('RUNNING'),
    startedAt: timestampColumn('started_at').notNull().defaultNow(),
    finishedAt: timestampColumn('finished_at'),
    inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' }).notNull().default(0),
    costMicros: micros('cost_micros')
      .notNull()
      .default(sql`0`),
    error: jsonb('error'),
    traceId: text('trace_id'),
  },
  (t) => [
    unique('uq_agent_executions_tenant_id').on(t.tenantId, t.id),
    unique('uq_agent_executions_attempt').on(t.tenantId, t.taskId, t.attempt),
    // At most one live attempt per task, whatever the application does.
    uniqueIndex('uq_agent_executions_one_running')
      .on(t.tenantId, t.taskId)
      .where(sql`${t.status} = 'RUNNING'`),
    foreignKey({
      name: 'fk_agent_executions_task',
      columns: [t.tenantId, t.taskId],
      foreignColumns: [tasks.tenantId, tasks.id],
    }).onDelete('cascade'),
    check('ck_agent_executions_status', oneOf(t.status, EXECUTION_STATUSES)),
    check('ck_agent_executions_attempt', sql`${t.attempt} >= 1`),
    check(
      'ck_agent_executions_running_unfinished',
      sql`${t.status} <> 'RUNNING' OR ${t.finishedAt} IS NULL`,
    ),
    check(
      'ck_agent_executions_amounts',
      sql`${t.inputTokens} >= 0 AND ${t.outputTokens} >= 0 AND ${t.cacheReadTokens} >= 0 AND ${t.costMicros} >= 0`,
    ),
  ],
);

export const executionSteps = pgTable(
  'execution_steps',
  {
    id: id(),
    tenantId: tenantId(),
    executionId: uuid('execution_id').notNull(),
    stepNo: integer('step_no').notNull(),
    kind: text('kind', { enum: EXECUTION_STEP_KINDS }).notNull(),
    content: jsonb('content').notNull(),
    tokens: integer('tokens'),
    latencyMs: integer('latency_ms'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_execution_steps_number').on(t.tenantId, t.executionId, t.stepNo),
    foreignKey({
      name: 'fk_execution_steps_execution',
      columns: [t.tenantId, t.executionId],
      foreignColumns: [agentExecutions.tenantId, agentExecutions.id],
    }).onDelete('cascade'),
    check('ck_execution_steps_kind', oneOf(t.kind, EXECUTION_STEP_KINDS)),
    check('ck_execution_steps_number', sql`${t.stepNo} >= 0`),
  ],
);

/** Append-only record of every policy evaluation. */
export const policyDecisions = pgTable(
  'policy_decisions',
  {
    id: id(),
    tenantId: tenantId(),
    subjectKind: text('subject_kind', { enum: ACTOR_KINDS }).notNull(),
    subjectId: text('subject_id').notNull(),
    actionClass: text('action_class', { enum: ACTION_CLASSES }).notNull(),
    toolKey: text('tool_key'),
    resourceRef: jsonb('resource_ref'),
    decision: text('decision', { enum: POLICY_DECISIONS }).notNull(),
    reasonCode: text('reason_code').notNull(),
    policyIds: text('policy_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    policyVersion: text('policy_version').notNull(),
    effectiveAutonomyLevel: smallint('effective_autonomy_level').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_policy_decisions_tenant_id').on(t.tenantId, t.id),
    index('ix_policy_decisions_tenant_created').on(t.tenantId, t.createdAt),
    check('ck_policy_decisions_subject', oneOf(t.subjectKind, ACTOR_KINDS)),
    check('ck_policy_decisions_action', oneOf(t.actionClass, ACTION_CLASSES)),
    check('ck_policy_decisions_decision', oneOf(t.decision, POLICY_DECISIONS)),
    check('ck_policy_decisions_autonomy', sql`${t.effectiveAutonomyLevel} BETWEEN 1 AND 3`),
  ],
);

export const toolCalls = pgTable(
  'tool_calls',
  {
    id: id(),
    tenantId: tenantId(),
    executionId: uuid('execution_id').notNull(),
    stepNo: integer('step_no').notNull(),
    callId: text('call_id').notNull(),
    toolKey: text('tool_key').notNull(),
    actionClass: text('action_class', { enum: ACTION_CLASSES }).notNull(),
    input: jsonb('input').notNull(),
    status: text('status', { enum: TOOL_CALL_STATUSES }).notNull(),
    output: jsonb('output'),
    idempotencyKey: text('idempotency_key').notNull(),
    /** Required: no tool call exists without a policy decision (SEC-AC-4). */
    policyDecisionId: uuid('policy_decision_id').notNull(),
    costMicros: micros('cost_micros')
      .notNull()
      .default(sql`0`),
    latencyMs: integer('latency_ms'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_tool_calls_tenant_id').on(t.tenantId, t.id),
    unique('uq_tool_calls_idempotency').on(t.tenantId, t.idempotencyKey),
    index('ix_tool_calls_tenant_execution').on(t.tenantId, t.executionId),
    foreignKey({
      name: 'fk_tool_calls_execution',
      columns: [t.tenantId, t.executionId],
      foreignColumns: [agentExecutions.tenantId, agentExecutions.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_tool_calls_policy_decision',
      columns: [t.tenantId, t.policyDecisionId],
      foreignColumns: [policyDecisions.tenantId, policyDecisions.id],
    }),
    check('ck_tool_calls_status', oneOf(t.status, TOOL_CALL_STATUSES)),
    check('ck_tool_calls_action', oneOf(t.actionClass, ACTION_CLASSES)),
  ],
);

export const approvals = pgTable(
  'approvals',
  {
    id: id(),
    tenantId: tenantId(),
    taskId: uuid('task_id').notNull(),
    toolCallId: uuid('tool_call_id'),
    policyDecisionId: uuid('policy_decision_id').notNull(),
    actionClass: text('action_class', { enum: ACTION_CLASSES }).notNull(),
    actionPayload: jsonb('action_payload').notNull(),
    /** An approval authorises exactly this payload. */
    payloadHash: text('payload_hash').notNull(),
    preview: jsonb('preview'),
    status: text('status', { enum: APPROVAL_STATUSES }).notNull().default('PENDING'),
    requestedAt: timestampColumn('requested_at').notNull().defaultNow(),
    expiresAt: timestampColumn('expires_at').notNull(),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestampColumn('resolved_at'),
    decisionReason: text('decision_reason'),
  },
  (t) => [
    unique('uq_approvals_tenant_id').on(t.tenantId, t.id),
    uniqueIndex('uq_approvals_one_pending')
      .on(t.tenantId, t.toolCallId)
      .where(sql`${t.status} = 'PENDING'`),
    index('ix_approvals_tenant_status').on(t.tenantId, t.status),
    foreignKey({
      name: 'fk_approvals_task',
      columns: [t.tenantId, t.taskId],
      foreignColumns: [tasks.tenantId, tasks.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_approvals_tool_call',
      columns: [t.tenantId, t.toolCallId],
      foreignColumns: [toolCalls.tenantId, toolCalls.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_approvals_policy_decision',
      columns: [t.tenantId, t.policyDecisionId],
      foreignColumns: [policyDecisions.tenantId, policyDecisions.id],
    }),
    check('ck_approvals_status', oneOf(t.status, APPROVAL_STATUSES)),
    check('ck_approvals_action', oneOf(t.actionClass, ACTION_CLASSES)),
    check('ck_approvals_expiry', sql`${t.expiresAt} > ${t.requestedAt}`),
    check('ck_approvals_resolution', sql`(${t.status} = 'PENDING') = (${t.resolvedAt} IS NULL)`),
  ],
);

/** Transactional outbox and domain event log (ADR-0006). */
export const events = pgTable(
  'events',
  {
    id: id(),
    tenantId: tenantId(),
    eventType: text('event_type').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    source: jsonb('source').notNull(),
    correlationId: uuid('correlation_id').notNull(),
    causationId: uuid('causation_id'),
    entityRefs: jsonb('entity_refs').notNull(),
    payload: jsonb('payload').notNull(),
    occurredAt: timestampColumn('occurred_at').notNull(),
    /** The only column the application may change. */
    publishedAt: timestampColumn('published_at'),
    traceContext: text('trace_context'),
  },
  (t) => [
    unique('uq_events_tenant_id').on(t.tenantId, t.id),
    index('ix_events_unpublished')
      .on(t.occurredAt)
      .where(sql`${t.publishedAt} IS NULL`),
    index('ix_events_tenant_correlation').on(t.tenantId, t.correlationId),
    index('ix_events_tenant_type_occurred').on(t.tenantId, t.eventType, t.occurredAt),
    check('ck_events_schema_version', sql`${t.schemaVersion} >= 1`),
  ],
);

export const eventConsumptions = pgTable(
  'event_consumptions',
  {
    tenantId: tenantId(),
    eventId: uuid('event_id').notNull(),
    consumer: text('consumer').notNull(),
    status: text('status', { enum: EVENT_CONSUMPTION_STATUSES }).notNull(),
    attempts: integer('attempts').notNull().default(1),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_event_consumptions', columns: [t.tenantId, t.eventId, t.consumer] }),
    foreignKey({
      name: 'fk_event_consumptions_event',
      columns: [t.tenantId, t.eventId],
      foreignColumns: [events.tenantId, events.id],
    }).onDelete('cascade'),
    check('ck_event_consumptions_status', oneOf(t.status, EVENT_CONSUMPTION_STATUSES)),
  ],
);

/** Append-only metering of model and paid tool usage. */
export const usageRecords = pgTable(
  'usage_records',
  {
    id: id(),
    tenantId: tenantId(),
    executionId: uuid('execution_id'),
    workflowRunId: uuid('workflow_run_id'),
    agentKey: text('agent_key')
      .notNull()
      .references(() => agents.key),
    provider: text('provider').notNull(),
    resource: text('resource').notNull(),
    unit: text('unit', { enum: USAGE_UNITS }).notNull(),
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    /** Price of one million units: a single token costs less than one micro. */
    pricePerMillionMicros: micros('price_per_million_micros').notNull(),
    costMicros: micros('cost_micros').notNull(),
    priceSource: text('price_source', { enum: PRICE_SOURCES }).notNull(),
    occurredAt: timestampColumn('occurred_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'fk_usage_records_execution',
      columns: [t.tenantId, t.executionId],
      foreignColumns: [agentExecutions.tenantId, agentExecutions.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_usage_records_workflow_run',
      columns: [t.tenantId, t.workflowRunId],
      foreignColumns: [workflowRuns.tenantId, workflowRuns.id],
    }).onDelete('cascade'),
    index('ix_usage_records_tenant_occurred').on(t.tenantId, t.occurredAt),
    index('ix_usage_records_tenant_agent_occurred').on(t.tenantId, t.agentKey, t.occurredAt),
    check('ck_usage_records_unit', oneOf(t.unit, USAGE_UNITS)),
    check('ck_usage_records_price_source', oneOf(t.priceSource, PRICE_SOURCES)),
    check(
      'ck_usage_records_amounts',
      sql`${t.quantity} >= 0 AND ${t.pricePerMillionMicros} >= 0 AND ${t.costMicros} >= 0`,
    ),
  ],
);

/**
 * Money set aside for model calls in progress, so that concurrent calls cannot
 * together exceed a budget. Removed when the call's cost is recorded.
 */
export const budgetReservations = pgTable(
  'budget_reservations',
  {
    id: id(),
    tenantId: tenantId(),
    executionId: uuid('execution_id').notNull(),
    workflowRunId: uuid('workflow_run_id'),
    agentKey: text('agent_key')
      .notNull()
      .references(() => agents.key),
    amountMicros: micros('amount_micros').notNull(),
    createdAt: createdAt(),
    /** A reservation left by a crashed process stops counting after this. */
    expiresAt: timestampColumn('expires_at').notNull(),
  },
  (t) => [
    unique('uq_budget_reservations_tenant_id').on(t.tenantId, t.id),
    foreignKey({
      name: 'fk_budget_reservations_execution',
      columns: [t.tenantId, t.executionId],
      foreignColumns: [agentExecutions.tenantId, agentExecutions.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_budget_reservations_workflow_run',
      columns: [t.tenantId, t.workflowRunId],
      foreignColumns: [workflowRuns.tenantId, workflowRuns.id],
    }).onDelete('cascade'),
    index('ix_budget_reservations_tenant').on(t.tenantId, t.expiresAt),
    check('ck_budget_reservations_amount', sql`${t.amountMicros} >= 0`),
  ],
);

export const schedules = pgTable(
  'schedules',
  {
    id: id(),
    tenantId: tenantId(),
    cron: text('cron').notNull(),
    timezone: text('timezone').notNull(),
    targetKind: text('target_kind', { enum: SCHEDULE_TARGET_KINDS }).notNull(),
    targetInput: jsonb('target_input').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    nextRunAt: timestampColumn('next_run_at'),
    lastRunAt: timestampColumn('last_run_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_schedules_tenant_id').on(t.tenantId, t.id),
    index('ix_schedules_due')
      .on(t.nextRunAt)
      .where(sql`${t.enabled}`),
    check('ck_schedules_target_kind', oneOf(t.targetKind, SCHEDULE_TARGET_KINDS)),
  ],
);
