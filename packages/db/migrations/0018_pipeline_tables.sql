CREATE TABLE "campaign_leads" (
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_campaign_leads" PRIMARY KEY("tenant_id","campaign_id","lead_id")
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"objective" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_campaigns_tenant_id" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"domain" "citext",
	"country_code" text,
	"source" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_companies_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_companies_country" CHECK ("companies"."country_code" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"role_title" text,
	"email" "citext",
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_contacts_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_contacts_company_id" UNIQUE("tenant_id","company_id","id")
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"campaign_id" uuid,
	"channel" text NOT NULL,
	"external_thread_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_conversations_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_conversations_channel" UNIQUE("tenant_id","id","channel"),
	CONSTRAINT "uq_conversations_thread" UNIQUE("tenant_id","channel","external_thread_id"),
	CONSTRAINT "ck_conversations_channel" CHECK ("conversations"."channel" IN ('EMAIL', 'CHAT', 'CALL', 'MEETING', 'OTHER'))
);
--> statement-breakpoint
CREATE TABLE "evidence_claims" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"type" text NOT NULL,
	"quote" text NOT NULL,
	"quote_start" integer NOT NULL,
	"quote_end" integer NOT NULL,
	"directness" text NOT NULL,
	"confidence_percent" smallint NOT NULL,
	"explanation" text NOT NULL,
	"verification" text DEFAULT 'UNVERIFIED' NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"execution_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_evidence_claims_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_evidence_claims_span" UNIQUE("tenant_id","message_id","type","quote_start","quote_end"),
	CONSTRAINT "ck_evidence_claims_type" CHECK ("evidence_claims"."type" IN ('PROBLEM_SIGNAL', 'PAST_BEHAVIOUR', 'CURRENT_WORKFLOW', 'EXISTING_ALTERNATIVE', 'CURRENT_EXPENDITURE', 'OPERATIONAL_IMPACT', 'OBJECTION', 'COMPLIMENT', 'HYPOTHETICAL_INTEREST', 'FEATURE_REQUEST', 'DECISION_MAKER_SIGNAL', 'COMMITMENT', 'ADVANCEMENT', 'OPT_OUT')),
	CONSTRAINT "ck_evidence_claims_directness" CHECK ("evidence_claims"."directness" IN ('STATED', 'INFERRED')),
	CONSTRAINT "ck_evidence_claims_verification" CHECK ("evidence_claims"."verification" IN ('UNVERIFIED', 'HUMAN_CONFIRMED', 'HUMAN_REJECTED')),
	CONSTRAINT "ck_evidence_claims_span" CHECK ("evidence_claims"."quote_start" >= 0 AND "evidence_claims"."quote_end" > "evidence_claims"."quote_start"
          AND char_length("evidence_claims"."quote") = "evidence_claims"."quote_end" - "evidence_claims"."quote_start"),
	CONSTRAINT "ck_evidence_claims_confidence" CHECK ("evidence_claims"."confidence_percent" BETWEEN 0 AND 100),
	CONSTRAINT "ck_evidence_claims_verified" CHECK (("evidence_claims"."verification" = 'UNVERIFIED') = ("evidence_claims"."verified_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"stage" text DEFAULT 'PROSPECT' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_leads_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_leads_company" UNIQUE("tenant_id","company_id"),
	CONSTRAINT "uq_leads_id_company" UNIQUE("tenant_id","id","company_id"),
	CONSTRAINT "ck_leads_stage" CHECK ("leads"."stage" IN ('PROSPECT', 'AUDITED', 'QUALIFIED', 'DISQUALIFIED', 'IN_REVIEW', 'CONTACTED', 'ENGAGED', 'OPPORTUNITY', 'WON', 'LOST', 'ARCHIVED'))
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"direction" text NOT NULL,
	"external_id" text NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"opt_out_rule" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_messages_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_messages_conversation" UNIQUE("tenant_id","conversation_id","id"),
	CONSTRAINT "uq_messages_external" UNIQUE("tenant_id","channel","external_id"),
	CONSTRAINT "ck_messages_channel" CHECK ("messages"."channel" IN ('EMAIL', 'CHAT', 'CALL', 'MEETING', 'OTHER')),
	CONSTRAINT "ck_messages_direction" CHECK ("messages"."direction" IN ('INBOUND', 'OUTBOUND')),
	CONSTRAINT "ck_messages_body" CHECK (char_length("messages"."body") BETWEEN 1 AND 20000),
	CONSTRAINT "ck_messages_opt_out" CHECK ("messages"."opt_out_rule" IS NULL OR "messages"."direction" = 'INBOUND')
);
--> statement-breakpoint
CREATE TABLE "suppression_list" (
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"value" "citext" NOT NULL,
	"reason" text NOT NULL,
	"source_message_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_suppression_list" PRIMARY KEY("tenant_id","kind","value"),
	CONSTRAINT "ck_suppression_list_kind" CHECK ("suppression_list"."kind" IN ('EMAIL', 'DOMAIN', 'CONTACT')),
	CONSTRAINT "ck_suppression_list_reason" CHECK ("suppression_list"."reason" IN ('OPT_OUT', 'MANUAL'))
);
--> statement-breakpoint
ALTER TABLE "campaign_leads" ADD CONSTRAINT "campaign_leads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_leads" ADD CONSTRAINT "fk_campaign_leads_campaign" FOREIGN KEY ("tenant_id","campaign_id") REFERENCES "public"."campaigns"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_leads" ADD CONSTRAINT "fk_campaign_leads_lead" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "fk_contacts_company" FOREIGN KEY ("tenant_id","company_id") REFERENCES "public"."companies"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "fk_conversations_lead" FOREIGN KEY ("tenant_id","lead_id","company_id") REFERENCES "public"."leads"("tenant_id","id","company_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "fk_conversations_contact" FOREIGN KEY ("tenant_id","company_id","contact_id") REFERENCES "public"."contacts"("tenant_id","company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "fk_conversations_campaign_lead" FOREIGN KEY ("tenant_id","campaign_id","lead_id") REFERENCES "public"."campaign_leads"("tenant_id","campaign_id","lead_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_claims" ADD CONSTRAINT "evidence_claims_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_claims" ADD CONSTRAINT "evidence_claims_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_claims" ADD CONSTRAINT "fk_evidence_claims_message" FOREIGN KEY ("tenant_id","conversation_id","message_id") REFERENCES "public"."messages"("tenant_id","conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_claims" ADD CONSTRAINT "fk_evidence_claims_execution" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."agent_executions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "fk_leads_company" FOREIGN KEY ("tenant_id","company_id") REFERENCES "public"."companies"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "fk_messages_conversation" FOREIGN KEY ("tenant_id","conversation_id","channel") REFERENCES "public"."conversations"("tenant_id","id","channel") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression_list" ADD CONSTRAINT "suppression_list_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression_list" ADD CONSTRAINT "suppression_list_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression_list" ADD CONSTRAINT "fk_suppression_list_message" FOREIGN KEY ("tenant_id","source_message_id") REFERENCES "public"."messages"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_campaign_leads_lead" ON "campaign_leads" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_companies_domain" ON "companies" USING btree ("tenant_id","domain") WHERE "companies"."domain" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_contacts_email" ON "contacts" USING btree ("tenant_id","email") WHERE "contacts"."email" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ix_conversations_lead" ON "conversations" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE INDEX "ix_conversations_contact" ON "conversations" USING btree ("tenant_id","contact_id");--> statement-breakpoint
CREATE INDEX "ix_conversations_campaign" ON "conversations" USING btree ("tenant_id","campaign_id");--> statement-breakpoint
CREATE INDEX "ix_evidence_claims_conversation" ON "evidence_claims" USING btree ("tenant_id","conversation_id");--> statement-breakpoint
CREATE INDEX "ix_evidence_claims_execution" ON "evidence_claims" USING btree ("tenant_id","execution_id");--> statement-breakpoint
CREATE INDEX "ix_evidence_claims_type" ON "evidence_claims" USING btree ("tenant_id","type");--> statement-breakpoint
CREATE INDEX "ix_messages_conversation_occurred" ON "messages" USING btree ("tenant_id","conversation_id","occurred_at");--> statement-breakpoint
CREATE INDEX "ix_suppression_list_message" ON "suppression_list" USING btree ("tenant_id","source_message_id");