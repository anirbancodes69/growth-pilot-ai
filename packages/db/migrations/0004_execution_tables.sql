CREATE TABLE "agent_executions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"agent_version_id" uuid NOT NULL,
	"model_config" jsonb NOT NULL,
	"status" text DEFAULT 'RUNNING' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_read_tokens" bigint DEFAULT 0 NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"error" jsonb,
	"trace_id" text,
	CONSTRAINT "uq_agent_executions_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_agent_executions_attempt" UNIQUE("tenant_id","task_id","attempt"),
	CONSTRAINT "ck_agent_executions_status" CHECK ("agent_executions"."status" IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'SUSPENDED', 'ABANDONED')),
	CONSTRAINT "ck_agent_executions_attempt" CHECK ("agent_executions"."attempt" >= 1),
	CONSTRAINT "ck_agent_executions_running_unfinished" CHECK ("agent_executions"."status" <> 'RUNNING' OR "agent_executions"."finished_at" IS NULL),
	CONSTRAINT "ck_agent_executions_amounts" CHECK ("agent_executions"."input_tokens" >= 0 AND "agent_executions"."output_tokens" >= 0 AND "agent_executions"."cache_read_tokens" >= 0 AND "agent_executions"."cost_micros" >= 0)
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"tool_call_id" uuid,
	"policy_decision_id" uuid NOT NULL,
	"action_class" text NOT NULL,
	"action_payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"preview" jsonb,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"decision_reason" text,
	CONSTRAINT "uq_approvals_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_approvals_status" CHECK ("approvals"."status" IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED')),
	CONSTRAINT "ck_approvals_action" CHECK ("approvals"."action_class" IN ('INTERNAL_READ', 'INTERNAL_WRITE', 'EXTERNAL_READ', 'EXTERNAL_COMMUNICATION', 'CALENDAR_WRITE', 'FINANCIAL', 'CONTRACTUAL', 'IRREVERSIBLE')),
	CONSTRAINT "ck_approvals_expiry" CHECK ("approvals"."expires_at" > "approvals"."requested_at"),
	CONSTRAINT "ck_approvals_resolution" CHECK (("approvals"."status" = 'PENDING') = ("approvals"."resolved_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "event_consumptions" (
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"consumer" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_event_consumptions" PRIMARY KEY("tenant_id","event_id","consumer"),
	CONSTRAINT "ck_event_consumptions_status" CHECK ("event_consumptions"."status" IN ('PROCESSED', 'FAILED'))
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"schema_version" integer NOT NULL,
	"source" jsonb NOT NULL,
	"correlation_id" uuid NOT NULL,
	"causation_id" uuid,
	"entity_refs" jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "uq_events_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_events_schema_version" CHECK ("events"."schema_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "execution_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_no" integer NOT NULL,
	"kind" text NOT NULL,
	"content" jsonb NOT NULL,
	"tokens" integer,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_execution_steps_number" UNIQUE("tenant_id","execution_id","step_no"),
	CONSTRAINT "ck_execution_steps_kind" CHECK ("execution_steps"."kind" IN ('MODEL_TURN', 'TOOL_RESULT', 'SYSTEM')),
	CONSTRAINT "ck_execution_steps_number" CHECK ("execution_steps"."step_no" >= 0)
);
--> statement-breakpoint
CREATE TABLE "policy_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"action_class" text NOT NULL,
	"tool_key" text,
	"resource_ref" jsonb,
	"decision" text NOT NULL,
	"reason_code" text NOT NULL,
	"policy_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"policy_version" text NOT NULL,
	"effective_autonomy_level" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_policy_decisions_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_policy_decisions_subject" CHECK ("policy_decisions"."subject_kind" IN ('user', 'agent', 'system')),
	CONSTRAINT "ck_policy_decisions_action" CHECK ("policy_decisions"."action_class" IN ('INTERNAL_READ', 'INTERNAL_WRITE', 'EXTERNAL_READ', 'EXTERNAL_COMMUNICATION', 'CALENDAR_WRITE', 'FINANCIAL', 'CONTRACTUAL', 'IRREVERSIBLE')),
	CONSTRAINT "ck_policy_decisions_decision" CHECK ("policy_decisions"."decision" IN ('ALLOW', 'DENY', 'REQUIRE_APPROVAL')),
	CONSTRAINT "ck_policy_decisions_autonomy" CHECK ("policy_decisions"."effective_autonomy_level" BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE TABLE "schedules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"cron" text NOT NULL,
	"timezone" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_input" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_schedules_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_schedules_target_kind" CHECK ("schedules"."target_kind" IN ('workflow_run', 'task'))
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workflow_run_id" uuid,
	"agent_key" text NOT NULL,
	"agent_version_id" uuid,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"input" jsonb NOT NULL,
	"output" jsonb,
	"priority" smallint DEFAULT 0 NOT NULL,
	"dedupe_key" text,
	"parent_task_id" uuid,
	"root_task_id" uuid NOT NULL,
	"depth" integer DEFAULT 0 NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"cancel_requested_at" timestamp with time zone,
	"last_error" jsonb,
	"created_by_kind" text NOT NULL,
	"created_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_tasks_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_tasks_dedupe" UNIQUE("tenant_id","dedupe_key"),
	CONSTRAINT "ck_tasks_status" CHECK ("tasks"."status" IN ('PENDING', 'QUEUED', 'RUNNING', 'WAITING_APPROVAL', 'RETRY_SCHEDULED', 'SUCCEEDED', 'FAILED', 'DEAD_LETTERED', 'CANCELLED')),
	CONSTRAINT "ck_tasks_created_by_kind" CHECK ("tasks"."created_by_kind" IN ('user', 'agent', 'system')),
	CONSTRAINT "ck_tasks_attempts" CHECK ("tasks"."attempt_count" >= 0 AND "tasks"."max_attempts" >= 1),
	CONSTRAINT "ck_tasks_lineage" CHECK (CASE WHEN "tasks"."parent_task_id" IS NULL THEN "tasks"."depth" = 0 AND "tasks"."root_task_id" = "tasks"."id"
          ELSE "tasks"."depth" > 0 AND "tasks"."root_task_id" <> "tasks"."id" END),
	CONSTRAINT "ck_tasks_running_has_lease" CHECK ("tasks"."status" <> 'RUNNING' OR ("tasks"."lease_owner" IS NOT NULL AND "tasks"."lease_expires_at" IS NOT NULL)),
	CONSTRAINT "ck_tasks_retry_has_time" CHECK ("tasks"."status" <> 'RETRY_SCHEDULED' OR "tasks"."next_attempt_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "tool_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_no" integer NOT NULL,
	"call_id" text NOT NULL,
	"tool_key" text NOT NULL,
	"action_class" text NOT NULL,
	"input" jsonb NOT NULL,
	"status" text NOT NULL,
	"output" jsonb,
	"idempotency_key" text NOT NULL,
	"policy_decision_id" uuid NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_tool_calls_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_tool_calls_idempotency" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "ck_tool_calls_status" CHECK ("tool_calls"."status" IN ('STARTED', 'SUCCEEDED', 'FAILED', 'DENIED', 'AWAITING_APPROVAL')),
	CONSTRAINT "ck_tool_calls_action" CHECK ("tool_calls"."action_class" IN ('INTERNAL_READ', 'INTERNAL_WRITE', 'EXTERNAL_READ', 'EXTERNAL_COMMUNICATION', 'CALENDAR_WRITE', 'FINANCIAL', 'CONTRACTUAL', 'IRREVERSIBLE'))
);
--> statement-breakpoint
CREATE TABLE "usage_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"execution_id" uuid,
	"workflow_run_id" uuid,
	"agent_key" text NOT NULL,
	"provider" text NOT NULL,
	"resource" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" bigint NOT NULL,
	"price_per_million_micros" bigint NOT NULL,
	"cost_micros" bigint NOT NULL,
	"price_source" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_usage_records_unit" CHECK ("usage_records"."unit" IN ('input_token', 'output_token', 'cache_read_token', 'cache_write_token', 'request')),
	CONSTRAINT "ck_usage_records_price_source" CHECK ("usage_records"."price_source" IN ('VERIFIED', 'ESTIMATED')),
	CONSTRAINT "ck_usage_records_amounts" CHECK ("usage_records"."quantity" >= 0 AND "usage_records"."price_per_million_micros" >= 0 AND "usage_records"."cost_micros" >= 0)
);
--> statement-breakpoint
CREATE TABLE "workflow_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"input" jsonb NOT NULL,
	"budget_micros" bigint NOT NULL,
	"spent_micros" bigint DEFAULT 0 NOT NULL,
	"max_tasks" integer DEFAULT 500 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_workflow_runs_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_workflow_runs_status" CHECK ("workflow_runs"."status" IN ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
	CONSTRAINT "ck_workflow_runs_amounts" CHECK ("workflow_runs"."budget_micros" >= 0 AND "workflow_runs"."spent_micros" >= 0),
	CONSTRAINT "ck_workflow_runs_max_tasks" CHECK ("workflow_runs"."max_tasks" > 0)
);
--> statement-breakpoint
CREATE TABLE "agent_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"agent_key" text NOT NULL,
	"version" text NOT NULL,
	"instructions_hash" text NOT NULL,
	"input_schema" jsonb NOT NULL,
	"output_schema" jsonb NOT NULL,
	"config" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_agent_versions_key_version" UNIQUE("agent_key","version"),
	CONSTRAINT "uq_agent_versions_key_id" UNIQUE("agent_key","id"),
	CONSTRAINT "ck_agent_versions_semver" CHECK ("agent_versions"."version" ~ '^[0-9]+\.[0-9]+\.[0-9]+$')
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"key" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_agents_key" CHECK ("agents"."key" ~ '^[a-z][a-z0-9_]{1,63}$'),
	CONSTRAINT "ck_agents_type" CHECK ("agents"."type" IN ('business', 'system')),
	CONSTRAINT "ck_agents_status" CHECK ("agents"."status" IN ('ACTIVE', 'DEPRECATED'))
);
--> statement-breakpoint
CREATE TABLE "tenant_agent_configs" (
	"tenant_id" uuid NOT NULL,
	"agent_key" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"autonomy_level" smallint,
	"pinned_version" text,
	"daily_budget_micros" bigint,
	"tool_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_tenant_agent_configs" PRIMARY KEY("tenant_id","agent_key"),
	CONSTRAINT "ck_tenant_agent_configs_autonomy" CHECK ("tenant_agent_configs"."autonomy_level" BETWEEN 1 AND 3),
	CONSTRAINT "ck_tenant_agent_configs_budget" CHECK ("tenant_agent_configs"."daily_budget_micros" >= 0)
);
--> statement-breakpoint
ALTER TABLE "agent_executions" ADD CONSTRAINT "agent_executions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_executions" ADD CONSTRAINT "agent_executions_agent_version_id_agent_versions_id_fk" FOREIGN KEY ("agent_version_id") REFERENCES "public"."agent_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_executions" ADD CONSTRAINT "fk_agent_executions_task" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."tasks"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_task" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."tasks"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_tool_call" FOREIGN KEY ("tenant_id","tool_call_id") REFERENCES "public"."tool_calls"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_policy_decision" FOREIGN KEY ("tenant_id","policy_decision_id") REFERENCES "public"."policy_decisions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_consumptions" ADD CONSTRAINT "event_consumptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_consumptions" ADD CONSTRAINT "fk_event_consumptions_event" FOREIGN KEY ("tenant_id","event_id") REFERENCES "public"."events"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_steps" ADD CONSTRAINT "execution_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_steps" ADD CONSTRAINT "fk_execution_steps_execution" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."agent_executions"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_decisions" ADD CONSTRAINT "policy_decisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_agent_key_agents_key_fk" FOREIGN KEY ("agent_key") REFERENCES "public"."agents"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "fk_tasks_workflow_run" FOREIGN KEY ("tenant_id","workflow_run_id") REFERENCES "public"."workflow_runs"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "fk_tasks_agent_version" FOREIGN KEY ("agent_key","agent_version_id") REFERENCES "public"."agent_versions"("agent_key","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "fk_tasks_parent" FOREIGN KEY ("tenant_id","parent_task_id") REFERENCES "public"."tasks"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "fk_tasks_root" FOREIGN KEY ("tenant_id","root_task_id") REFERENCES "public"."tasks"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "fk_tool_calls_execution" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."agent_executions"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "fk_tool_calls_policy_decision" FOREIGN KEY ("tenant_id","policy_decision_id") REFERENCES "public"."policy_decisions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_agent_key_agents_key_fk" FOREIGN KEY ("agent_key") REFERENCES "public"."agents"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "fk_usage_records_execution" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."agent_executions"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "fk_usage_records_workflow_run" FOREIGN KEY ("tenant_id","workflow_run_id") REFERENCES "public"."workflow_runs"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_versions" ADD CONSTRAINT "agent_versions_agent_key_agents_key_fk" FOREIGN KEY ("agent_key") REFERENCES "public"."agents"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_agent_configs" ADD CONSTRAINT "tenant_agent_configs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_agent_configs" ADD CONSTRAINT "tenant_agent_configs_agent_key_agents_key_fk" FOREIGN KEY ("agent_key") REFERENCES "public"."agents"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_agent_configs" ADD CONSTRAINT "fk_tenant_agent_configs_pinned_version" FOREIGN KEY ("agent_key","pinned_version") REFERENCES "public"."agent_versions"("agent_key","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agent_executions_one_running" ON "agent_executions" USING btree ("tenant_id","task_id") WHERE "agent_executions"."status" = 'RUNNING';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approvals_one_pending" ON "approvals" USING btree ("tenant_id","tool_call_id") WHERE "approvals"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "ix_approvals_tenant_status" ON "approvals" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "ix_events_unpublished" ON "events" USING btree ("occurred_at") WHERE "events"."published_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ix_events_tenant_correlation" ON "events" USING btree ("tenant_id","correlation_id");--> statement-breakpoint
CREATE INDEX "ix_events_tenant_type_occurred" ON "events" USING btree ("tenant_id","event_type","occurred_at");--> statement-breakpoint
CREATE INDEX "ix_policy_decisions_tenant_created" ON "policy_decisions" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "ix_schedules_due" ON "schedules" USING btree ("next_run_at") WHERE "schedules"."enabled";--> statement-breakpoint
CREATE INDEX "ix_tasks_status_next_attempt" ON "tasks" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "ix_tasks_expired_lease" ON "tasks" USING btree ("status","lease_expires_at") WHERE "tasks"."status" = 'RUNNING';--> statement-breakpoint
CREATE INDEX "ix_tasks_tenant_run" ON "tasks" USING btree ("tenant_id","workflow_run_id");--> statement-breakpoint
CREATE INDEX "ix_tasks_tenant_agent_status" ON "tasks" USING btree ("tenant_id","agent_key","status");--> statement-breakpoint
CREATE INDEX "ix_tasks_tenant_parent" ON "tasks" USING btree ("tenant_id","parent_task_id");--> statement-breakpoint
CREATE INDEX "ix_tasks_tenant_root" ON "tasks" USING btree ("tenant_id","root_task_id");--> statement-breakpoint
CREATE INDEX "ix_tool_calls_tenant_execution" ON "tool_calls" USING btree ("tenant_id","execution_id");--> statement-breakpoint
CREATE INDEX "ix_usage_records_tenant_occurred" ON "usage_records" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE INDEX "ix_usage_records_tenant_agent_occurred" ON "usage_records" USING btree ("tenant_id","agent_key","occurred_at");