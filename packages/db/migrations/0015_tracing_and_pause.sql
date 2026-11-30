ALTER TABLE "events" ADD COLUMN "trace_context" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "trace_context" text;--> statement-breakpoint
ALTER TABLE "tenant_agent_configs" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenant_agent_configs" ADD COLUMN "paused_reason" text;--> statement-breakpoint
ALTER TABLE "tenant_agent_configs" ADD COLUMN "resumed_at" timestamp with time zone;