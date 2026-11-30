import type { z } from 'zod';

import {
  agentListResponseSchema,
  agentResponseSchema,
  agentVersionListResponseSchema,
  updateAgentConfigRequestSchema,
} from './api/agents.js';
import {
  approvalListResponseSchema,
  approvalResponseSchema,
  listApprovalsQuerySchema,
  resolveApprovalRequestSchema,
} from './api/approvals.js';
import {
  loginRequestSchema,
  loginResponseSchema,
  registerRequestSchema,
  registerResponseSchema,
  sessionResponseSchema,
} from './api/auth.js';
import {
  executionDetailResponseSchema,
  executionStepListResponseSchema,
} from './api/executions.js';
import {
  createTaskRequestSchema,
  createWorkflowRunRequestSchema,
  listTasksQuerySchema,
  listWorkflowRunsQuerySchema,
  taskDetailResponseSchema,
  taskListResponseSchema,
  taskResponseSchema,
  workflowRunDetailResponseSchema,
  workflowRunListResponseSchema,
  workflowRunResponseSchema,
} from './api/tasks.js';
import {
  createTenantRequestSchema,
  createTenantResponseSchema,
  tenantResponseSchema,
  updateTenantRequestSchema,
} from './api/tenants.js';
import {
  agentHealthResponseSchema,
  monitoringQuerySchema,
  queueHealthResponseSchema,
} from './api/monitoring.js';
import {
  addMessageRequestSchema,
  addMessageResponseSchema,
  campaignListResponseSchema,
  campaignResponseSchema,
  claimListResponseSchema,
  claimResponseSchema,
  conversationDetailResponseSchema,
  conversationListResponseSchema,
  createCampaignRequestSchema,
  createConversationRequestSchema,
  createSuppressionRequestSchema,
  createSuppressionResponseSchema,
  importConversationResponseSchema,
  importProspectRequestSchema,
  importProspectResponseSchema,
  listConversationsQuerySchema,
  listProspectsQuerySchema,
  messageListResponseSchema,
  pageQuerySchema,
  prospectListResponseSchema,
  prospectResponseSchema,
  suppressionListResponseSchema,
} from './api/pipeline.js';
import { usageQuerySchema, usageResponseSchema } from './api/usage.js';
import { EVENT_DEFINITIONS } from './events/registry.js';
import { problemDetailsSchema } from './problem.js';

export interface PublishedContract {
  /** Snapshot path relative to the contract snapshot directory, without extension. */
  readonly name: string;
  readonly schema: z.ZodType;
  /** `input`: what a producer or client sends. `output`: what we emit. */
  readonly io: 'input' | 'output';
}

const api = (name: string, schema: z.ZodType, io: 'input' | 'output'): PublishedContract => ({
  name: `api/v1/${name}`,
  schema,
  io,
});

/** Everything whose shape other components depend on. Each entry is snapshotted. */
export const PUBLISHED_CONTRACTS: readonly PublishedContract[] = [
  ...EVENT_DEFINITIONS.map((definition): PublishedContract => ({
    name: `events/${definition.eventType}.v${String(definition.schemaVersion)}`,
    schema: definition.schema,
    io: 'input',
  })),
  api('problem-details', problemDetailsSchema, 'output'),
  api('register.request', registerRequestSchema, 'input'),
  api('register.response', registerResponseSchema, 'output'),
  api('login.request', loginRequestSchema, 'input'),
  api('login.response', loginResponseSchema, 'output'),
  api('session.response', sessionResponseSchema, 'output'),
  api('create-tenant.request', createTenantRequestSchema, 'input'),
  api('create-tenant.response', createTenantResponseSchema, 'output'),
  api('update-tenant.request', updateTenantRequestSchema, 'input'),
  api('tenant.response', tenantResponseSchema, 'output'),
  api('agent.response', agentResponseSchema, 'output'),
  api('agent-list.response', agentListResponseSchema, 'output'),
  api('agent-version-list.response', agentVersionListResponseSchema, 'output'),
  api('update-agent-config.request', updateAgentConfigRequestSchema, 'input'),
  api('create-task.request', createTaskRequestSchema, 'input'),
  api('task.response', taskResponseSchema, 'output'),
  api('create-workflow-run.request', createWorkflowRunRequestSchema, 'input'),
  api('workflow-run.response', workflowRunResponseSchema, 'output'),
  api('list-tasks.query', listTasksQuerySchema, 'input'),
  api('task-detail.response', taskDetailResponseSchema, 'output'),
  api('task-list.response', taskListResponseSchema, 'output'),
  api('list-workflow-runs.query', listWorkflowRunsQuerySchema, 'input'),
  api('workflow-run-detail.response', workflowRunDetailResponseSchema, 'output'),
  api('workflow-run-list.response', workflowRunListResponseSchema, 'output'),
  api('approval.response', approvalResponseSchema, 'output'),
  api('approval-list.response', approvalListResponseSchema, 'output'),
  api('list-approvals.query', listApprovalsQuerySchema, 'input'),
  api('resolve-approval.request', resolveApprovalRequestSchema, 'input'),
  api('usage.query', usageQuerySchema, 'input'),
  api('usage.response', usageResponseSchema, 'output'),
  api('monitoring.query', monitoringQuerySchema, 'input'),
  api('agent-health.response', agentHealthResponseSchema, 'output'),
  api('queue-health.response', queueHealthResponseSchema, 'output'),
  api('execution-detail.response', executionDetailResponseSchema, 'output'),
  api('execution-step-list.response', executionStepListResponseSchema, 'output'),
  api('page.query', pageQuerySchema, 'input'),
  api('create-campaign.request', createCampaignRequestSchema, 'input'),
  api('campaign.response', campaignResponseSchema, 'output'),
  api('campaign-list.response', campaignListResponseSchema, 'output'),
  api('import-prospect.request', importProspectRequestSchema, 'input'),
  api('import-prospect.response', importProspectResponseSchema, 'output'),
  api('prospect.response', prospectResponseSchema, 'output'),
  api('list-prospects.query', listProspectsQuerySchema, 'input'),
  api('prospect-list.response', prospectListResponseSchema, 'output'),
  api('create-conversation.request', createConversationRequestSchema, 'input'),
  api('import-conversation.response', importConversationResponseSchema, 'output'),
  api('conversation-detail.response', conversationDetailResponseSchema, 'output'),
  api('list-conversations.query', listConversationsQuerySchema, 'input'),
  api('conversation-list.response', conversationListResponseSchema, 'output'),
  api('add-message.request', addMessageRequestSchema, 'input'),
  api('add-message.response', addMessageResponseSchema, 'output'),
  api('message-list.response', messageListResponseSchema, 'output'),
  api('create-suppression.request', createSuppressionRequestSchema, 'input'),
  api('create-suppression.response', createSuppressionResponseSchema, 'output'),
  api('suppression-list.response', suppressionListResponseSchema, 'output'),
  api('claim.response', claimResponseSchema, 'output'),
  api('claim-list.response', claimListResponseSchema, 'output'),
];
