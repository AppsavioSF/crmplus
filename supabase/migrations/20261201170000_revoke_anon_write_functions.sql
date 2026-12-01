-- Functions that write data are for signed-in users only.
-- record_audit, log_lead_discussion and merge_dispatch could be called without signing in. None of them could read or
-- change anything that way (they run with the caller's own rights and the row rules stop them), but there is no reason
-- for a signed-out caller to reach them. Signed-in users keep them. Safe to run twice.

begin;

revoke execute on function public.record_audit(text, text, text, text) from public, anon;
grant execute on function public.record_audit(text, text, text, text) to authenticated, service_role;

revoke execute on function public.log_lead_discussion(uuid, text, numeric, numeric, text, text, date) from public, anon;
grant execute on function public.log_lead_discussion(uuid, text, numeric, numeric, text, text, date) to authenticated, service_role;

revoke execute on function public.merge_dispatch(jsonb, jsonb) from public, anon;
grant execute on function public.merge_dispatch(jsonb, jsonb) to authenticated, service_role;

commit;
