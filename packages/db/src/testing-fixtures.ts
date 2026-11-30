// Test support (not part of production builds): one row in every tenant table.
//
// The isolation suite fails for any tenant table without a row here, so a new
// table cannot be added without being tested for cross-tenant access.
import { uuidv7 } from '@growthpilot/shared';
import type pg from 'pg';

export interface SeededTenant {
  readonly tenantId: string;
  readonly userId: string;
  readonly agentKey: string;
  readonly agentVersionId: string;
  readonly workflowRunId: string;
  readonly taskId: string;
  readonly executionId: string;
  readonly policyDecisionId: string;
  readonly toolCallId: string;
  readonly eventId: string;
  readonly campaignId: string;
  readonly companyId: string;
  readonly contactId: string;
  readonly leadId: string;
  readonly conversationId: string;
  readonly messageId: string;
}

/** Inserts rows with an administrative connection (which bypasses row-level security). */
export async function seedTenant(admin: pg.Client): Promise<SeededTenant> {
  const tenantId = uuidv7();
  const userId = uuidv7();
  const insert = (text: string, values: unknown[]) => admin.query(text, values);

  await insert('insert into users (id, email, password_hash) values ($1, $2, $3)', [
    userId,
    `${userId}@example.test`,
    'not-a-real-hash',
  ]);
  await insert('insert into tenants (id, name, slug) values ($1, $2, $3)', [
    tenantId,
    'Fixture',
    tenantId,
  ]);
  await insert(
    "insert into memberships (id, tenant_id, user_id, role) values ($1, $2, $3, 'OWNER')",
    [uuidv7(), tenantId, userId],
  );
  await insert(
    "insert into audit_logs (id, tenant_id, actor_kind, actor_id, action) values ($1, $2, 'user', $3, 'fixture.created')",
    [uuidv7(), tenantId, userId],
  );
  await insert(
    `insert into idempotency_keys (tenant_id, key, request_hash, expires_at)
     values ($1, 'fixture', 'hash', now() + interval '1 day')`,
    [tenantId],
  );

  const agentKey = `fixture_${tenantId.replaceAll('-', '').slice(-12)}`;
  const agentVersionId = uuidv7();
  const workflowRunId = uuidv7();
  const taskId = uuidv7();
  const executionId = uuidv7();
  const policyDecisionId = uuidv7();
  const toolCallId = uuidv7();
  const eventId = uuidv7();
  const campaignId = uuidv7();
  const companyId = uuidv7();
  const contactId = uuidv7();
  const leadId = uuidv7();
  const conversationId = uuidv7();
  const messageId = uuidv7();

  await insert(
    "insert into agents (key, type, name, description) values ($1, 'system', 'Fixture', 'Fixture')",
    [agentKey],
  );
  await insert(
    `insert into agent_versions (id, agent_key, version, instructions_hash, input_schema, output_schema, config)
     values ($1, $2, '1.0.0', 'hash', '{}', '{}', '{}')`,
    [agentVersionId, agentKey],
  );
  await insert('insert into tenant_agent_configs (tenant_id, agent_key) values ($1, $2)', [
    tenantId,
    agentKey,
  ]);
  await insert(
    `insert into workflow_runs (id, tenant_id, kind, input, budget_micros)
     values ($1, $2, 'fixture_run', '{}', 1000)`,
    [workflowRunId, tenantId],
  );
  await insert(
    `insert into tasks (id, tenant_id, workflow_run_id, agent_key, input, root_task_id, max_attempts, created_by_kind)
     values ($1, $2, $3, $4, '{}', $1, 3, 'system')`,
    [taskId, tenantId, workflowRunId, agentKey],
  );
  await insert(
    `insert into agent_executions (id, tenant_id, task_id, attempt, agent_version_id, model_config)
     values ($1, $2, $3, 1, $4, '{}')`,
    [executionId, tenantId, taskId, agentVersionId],
  );
  await insert(
    `insert into execution_steps (id, tenant_id, execution_id, step_no, kind, content)
     values ($1, $2, $3, 0, 'SYSTEM', '{}')`,
    [uuidv7(), tenantId, executionId],
  );
  await insert(
    `insert into policy_decisions (id, tenant_id, subject_kind, subject_id, action_class, decision,
       reason_code, policy_version, effective_autonomy_level)
     values ($1, $2, 'agent', $3, 'INTERNAL_READ', 'ALLOW', 'FIXTURE', '1', 1)`,
    [policyDecisionId, tenantId, agentKey],
  );
  await insert(
    `insert into tool_calls (id, tenant_id, execution_id, step_no, call_id, tool_key, action_class,
       input, status, idempotency_key, policy_decision_id)
     values ($1, $2, $3, 0, 'call-1', 'fixture.read', 'INTERNAL_READ', '{}', 'SUCCEEDED', 'fixture-key', $4)`,
    [toolCallId, tenantId, executionId, policyDecisionId],
  );
  await insert(
    `insert into approvals (id, tenant_id, task_id, tool_call_id, policy_decision_id, action_class,
       action_payload, payload_hash, expires_at)
     values ($1, $2, $3, $4, $5, 'EXTERNAL_COMMUNICATION', '{}', 'hash', now() + interval '1 day')`,
    [uuidv7(), tenantId, taskId, toolCallId, policyDecisionId],
  );
  await insert(
    `insert into events (id, tenant_id, event_type, schema_version, source, correlation_id,
       entity_refs, payload, occurred_at)
     values ($1, $2, 'FIXTURE', 1, '{"kind":"system"}', $3, '[]', '{}', now())`,
    [eventId, tenantId, workflowRunId],
  );
  await insert(
    `insert into event_consumptions (tenant_id, event_id, consumer, status)
     values ($1, $2, 'fixture', 'PROCESSED')`,
    [tenantId, eventId],
  );
  await insert(
    `insert into usage_records (id, tenant_id, execution_id, workflow_run_id, agent_key, provider,
       resource, unit, quantity, price_per_million_micros, cost_micros, price_source)
     values ($1, $2, $3, $4, $5, 'fixture', 'model', 'input_token', 10, 100000, 1, 'ESTIMATED')`,
    [uuidv7(), tenantId, executionId, workflowRunId, agentKey],
  );
  await insert(
    `insert into budget_reservations (id, tenant_id, execution_id, workflow_run_id, agent_key,
       amount_micros, expires_at)
     values ($1, $2, $3, $4, $5, 0, now() - interval '1 day')`,
    [uuidv7(), tenantId, executionId, workflowRunId, agentKey],
  );
  await insert(
    `insert into schedules (id, tenant_id, cron, timezone, target_kind, target_input)
     values ($1, $2, '0 9 * * *', 'UTC', 'task', '{}')`,
    [uuidv7(), tenantId],
  );

  await insert("insert into campaigns (id, tenant_id, name) values ($1, $2, 'Fixture')", [
    campaignId,
    tenantId,
  ]);
  await insert(
    `insert into companies (id, tenant_id, name, domain, source)
     values ($1, $2, 'Fixture', 'fixture.test', '{}')`,
    [companyId, tenantId],
  );
  await insert(
    `insert into contacts (id, tenant_id, company_id, full_name, email, provenance)
     values ($1, $2, $3, 'Fixture Person', 'person@fixture.test', '{}')`,
    [contactId, tenantId, companyId],
  );
  await insert('insert into leads (id, tenant_id, company_id) values ($1, $2, $3)', [
    leadId,
    tenantId,
    companyId,
  ]);
  await insert('insert into campaign_leads (tenant_id, campaign_id, lead_id) values ($1, $2, $3)', [
    tenantId,
    campaignId,
    leadId,
  ]);
  await insert(
    `insert into conversations (id, tenant_id, lead_id, company_id, contact_id, campaign_id,
       channel, external_thread_id)
     values ($1, $2, $3, $4, $5, $6, 'EMAIL', 'fixture-thread')`,
    [conversationId, tenantId, leadId, companyId, contactId, campaignId],
  );
  await insert(
    `insert into messages (id, tenant_id, conversation_id, channel, direction, external_id, body,
       occurred_at)
     values ($1, $2, $3, 'EMAIL', 'INBOUND', 'fixture-message', 'Fixture body', now())`,
    [messageId, tenantId, conversationId],
  );
  await insert(
    `insert into suppression_list (tenant_id, kind, value, reason, source_message_id)
     values ($1, 'EMAIL', 'gone@fixture.test', 'OPT_OUT', $2)`,
    [tenantId, messageId],
  );
  await insert(
    `insert into evidence_claims (id, tenant_id, conversation_id, message_id, type, quote,
       quote_start, quote_end, directness, confidence_percent, explanation, execution_id)
     values ($1, $2, $3, $4, 'PROBLEM_SIGNAL', 'Fixture', 0, 7, 'STATED', 50, 'Fixture', $5)`,
    [uuidv7(), tenantId, conversationId, messageId, executionId],
  );

  return {
    tenantId,
    userId,
    agentKey,
    agentVersionId,
    workflowRunId,
    taskId,
    executionId,
    policyDecisionId,
    toolCallId,
    eventId,
    campaignId,
    companyId,
    contactId,
    leadId,
    conversationId,
    messageId,
  };
}
