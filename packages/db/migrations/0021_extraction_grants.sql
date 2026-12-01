-- Evidence extraction (GP-2.20) runs in the worker. It may read what it analyses,
-- add claims that no one has verified, and suppress a sender who asked not to be
-- contacted. It changes and removes nothing.

GRANT SELECT ON public.conversations, public.messages TO growthpilot_worker;
--> statement-breakpoint
-- Of a contact, only what suppressing them needs.
GRANT SELECT (id, tenant_id, email) ON public.contacts TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.evidence_claims, public.suppression_list TO growthpilot_worker;
--> statement-breakpoint
-- A model can never mark a claim verified.
CREATE POLICY evidence_claims_worker_unverified_only ON public.evidence_claims
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND verification = 'UNVERIFIED'
    AND verified_by IS NULL
    AND verified_at IS NULL
  );
--> statement-breakpoint
-- Only an opt-out traced to its message, and never in a person's name.
CREATE POLICY suppression_list_worker_opt_out_only ON public.suppression_list
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND reason = 'OPT_OUT'
    AND source_message_id IS NOT NULL
    AND created_by IS NULL
  );
