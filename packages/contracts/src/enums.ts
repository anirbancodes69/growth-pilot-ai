/**
 * Domain vocabularies shared by the database (CHECK constraints), the API and
 * events. Definitions: docs/GLOSSARY.md, docs/AGENT_LIFECYCLE.md,
 * docs/AUTONOMY_POLICY.md. Changing a value is a contract change.
 */

export const ROLES = ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'] as const;
export const TENANT_STATUSES = ['ACTIVE', 'SUSPENDED', 'DELETING'] as const;
export const USER_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export const AUTONOMY_LEVELS = [1, 2, 3] as const;
export const ACTOR_KINDS = ['user', 'agent', 'system'] as const;

export const AGENT_TYPES = ['business', 'system'] as const;
export const AGENT_STATUSES = ['ACTIVE', 'DEPRECATED'] as const;

export const WORKFLOW_RUN_STATUSES = [
  'PENDING',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
] as const;

export const TASK_STATUSES = [
  'PENDING',
  'QUEUED',
  'RUNNING',
  'WAITING_APPROVAL',
  'RETRY_SCHEDULED',
  'SUCCEEDED',
  'FAILED',
  'DEAD_LETTERED',
  'CANCELLED',
] as const;

export const EXECUTION_STATUSES = [
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'TIMED_OUT',
  'CANCELLED',
  'SUSPENDED',
  'ABANDONED',
] as const;

export const EXECUTION_STEP_KINDS = ['MODEL_TURN', 'TOOL_RESULT', 'SYSTEM'] as const;

export const ACTION_CLASSES = [
  'INTERNAL_READ',
  'INTERNAL_WRITE',
  'EXTERNAL_READ',
  'EXTERNAL_COMMUNICATION',
  'CALENDAR_WRITE',
  'FINANCIAL',
  'CONTRACTUAL',
  'IRREVERSIBLE',
] as const;

export const TOOL_CALL_STATUSES = [
  'STARTED',
  'SUCCEEDED',
  'FAILED',
  'DENIED',
  'AWAITING_APPROVAL',
] as const;

export const POLICY_DECISIONS = ['ALLOW', 'DENY', 'REQUIRE_APPROVAL'] as const;
export const APPROVAL_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
] as const;
export const APPROVAL_OUTCOMES = ['APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'] as const;
export const EVENT_CONSUMPTION_STATUSES = ['PROCESSED', 'FAILED'] as const;

export const USAGE_UNITS = [
  'input_token',
  'output_token',
  'cache_read_token',
  'cache_write_token',
  'request',
] as const;
export const PRICE_SOURCES = ['VERIFIED', 'ESTIMATED'] as const;
export const SCHEDULE_TARGET_KINDS = ['workflow_run', 'task'] as const;
export const BUDGET_SCOPES = ['workflow_run', 'agent_day', 'tenant_month'] as const;
export const USAGE_GROUPINGS = ['agent', 'model', 'day', 'workflow_run'] as const;
export const ALERT_RULES = [
  'failure_rate',
  'dead_letters',
  'queue_age',
  'abandoned_executions',
  'outbox_lag',
  'approval_backlog',
] as const;

// Growth pipeline (docs/GROWTH_PIPELINE_PLAN.md §4, docs/DATABASE_DESIGN.md §4.4).
export const LEAD_STAGES = [
  'PROSPECT',
  'AUDITED',
  'QUALIFIED',
  'DISQUALIFIED',
  'IN_REVIEW',
  'CONTACTED',
  'ENGAGED',
  'OPPORTUNITY',
  'WON',
  'LOST',
  'ARCHIVED',
] as const;
export const CONVERSATION_CHANNELS = ['EMAIL', 'CHAT', 'CALL', 'MEETING', 'OTHER'] as const;
export const MESSAGE_DIRECTIONS = ['INBOUND', 'OUTBOUND'] as const;
/** Longest message body, in characters. */
export const MAX_MESSAGE_LENGTH = 20_000;
export const SUPPRESSION_KINDS = ['EMAIL', 'DOMAIN', 'CONTACT'] as const;
export const SUPPRESSION_REASONS = ['OPT_OUT', 'MANUAL'] as const;
export const EVIDENCE_CLAIM_TYPES = [
  'PROBLEM_SIGNAL',
  'PAST_BEHAVIOUR',
  'CURRENT_WORKFLOW',
  'EXISTING_ALTERNATIVE',
  'CURRENT_EXPENDITURE',
  'OPERATIONAL_IMPACT',
  'OBJECTION',
  'COMPLIMENT',
  'HYPOTHETICAL_INTEREST',
  'FEATURE_REQUEST',
  'DECISION_MAKER_SIGNAL',
  'COMMITMENT',
  'ADVANCEMENT',
  'OPT_OUT',
] as const;
export const EVIDENCE_DIRECTNESS = ['STATED', 'INFERRED'] as const;
/** Set by a person only; a model can never set it. */
export const EVIDENCE_VERIFICATIONS = ['UNVERIFIED', 'HUMAN_CONFIRMED', 'HUMAN_REJECTED'] as const;

/**
 * Grows by addition (ADR-0022). A new value may appear only in event types or
 * versions introduced with it or later, so that older consumers never meet it.
 */
export const ENTITY_TYPES = [
  'tenant',
  'user',
  'workflow_run',
  'task',
  'agent_execution',
  'tool_call',
  'approval',
  'company',
  'contact',
  'lead',
  'website_audit',
  'campaign',
  'message',
  'conversation',
  'proposal',
  'deal',
  'report',
  'evidence_claim',
] as const;

export type Role = (typeof ROLES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type ActionClass = (typeof ACTION_CLASSES)[number];
export type PolicyDecisionKind = (typeof POLICY_DECISIONS)[number];
export type EntityType = (typeof ENTITY_TYPES)[number];
export type EvidenceClaimType = (typeof EVIDENCE_CLAIM_TYPES)[number];
export type EvidenceDirectness = (typeof EVIDENCE_DIRECTNESS)[number];
export type ConversationChannel = (typeof CONVERSATION_CHANNELS)[number];
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];
export type SuppressionKind = (typeof SUPPRESSION_KINDS)[number];
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];
