-- Evidence review (GP-2.21): the API records a person's decision. It still cannot
-- create or remove a claim, or change what was quoted; the worker role cannot
-- update claims at all.

GRANT UPDATE (verification, verified_by, verified_at)
  ON public.evidence_claims TO growthpilot_app;
