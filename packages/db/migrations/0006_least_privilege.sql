-- Findings of the GP-1.07..1.11 security review.

-- Analytics and support access never needs credentials or session identifiers.
REVOKE SELECT ON public.users, public.sessions FROM growthpilot_readonly;
--> statement-breakpoint

-- An approval authorises one exact action: what was requested cannot be
-- rewritten afterwards, only resolved.
REVOKE UPDATE ON public.approvals FROM growthpilot_app;
--> statement-breakpoint
GRANT UPDATE (status, resolved_by, resolved_at, decision_reason)
  ON public.approvals TO growthpilot_app;
--> statement-breakpoint

-- Likewise a tool call's input, idempotency key and policy decision are fixed
-- once recorded; only its outcome changes.
REVOKE UPDATE ON public.tool_calls FROM growthpilot_app;
--> statement-breakpoint
GRANT UPDATE (status, output, cost_micros, latency_ms, updated_at)
  ON public.tool_calls TO growthpilot_app;
