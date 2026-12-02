-- Check the Sales Confirmation numbering without leaving anything behind.
-- It adds a blank confirmation with no business unit, reads the number the database gives it, then stops with an error on
-- purpose, so the whole thing (the confirmation and the counter) is rolled back. The "error" below IS the result:
--   expected:  new confirmation number = SC-FGT445-2026-0010, business unit = Test 2
--   if it shows SC-2026-0014 and "none", the home business unit fallback is not working.
-- Run it in the Supabase SQL editor. It changes nothing.

do $$
declare n text; cid uuid; unit text;
begin
  insert into public.sales_confirmations (company_id) values (null) returning sc_no, company_id into n, cid;
  select name into unit from public.companies where id = cid;
  raise exception 'TEST RESULT (nothing is saved): new confirmation number = %, business unit = %', n, coalesce(unit, 'none');
end $$;
