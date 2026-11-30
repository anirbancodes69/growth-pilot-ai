-- Growth pipeline tables (GP-2.17): tenant isolation, and only the privileges the
-- API needs to import records. The worker role has no grants on them until an
-- agent reads or writes one; it has no default privileges.

CALL app.apply_tenant_isolation('public.campaigns');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.companies');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.contacts');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.leads');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.campaign_leads');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.conversations');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.messages');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.suppression_list');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.evidence_claims');
--> statement-breakpoint

-- Records are added. Source messages are what evidence quotes, and suppression
-- entries are what protects a person, so neither is ever rewritten or removed.
-- Later tasks grant the particular columns their features change. Rows still
-- disappear with their tenant.
REVOKE UPDATE, DELETE ON public.campaigns, public.companies, public.contacts,
  public.leads, public.campaign_leads, public.conversations, public.messages,
  public.suppression_list FROM growthpilot_app;
--> statement-breakpoint

-- Only an agent execution creates claims, and a model can never mark one
-- verified. Reviewing them (GP-2.21) grants the verification columns alone.
REVOKE INSERT, UPDATE, DELETE ON public.evidence_claims FROM growthpilot_app;
