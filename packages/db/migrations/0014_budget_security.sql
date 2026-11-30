-- Custom SQL migration file, put your code below! ---- Budget reservations (GP-1.20): written by the processes that call models.

CALL app.apply_tenant_isolation('public.budget_reservations');
--> statement-breakpoint
-- The API reports spending but never reserves it.
REVOKE INSERT, UPDATE, DELETE ON public.budget_reservations FROM growthpilot_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.budget_reservations TO growthpilot_worker;
