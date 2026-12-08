-- Fix after 20261204100000: the home dashboard and the Billing & dispatch dashboard read
-- pending_commission_bills() for anyone who sees orders. That function now needs
-- "See commission invoices", so for Sales it raised an error and the whole home page failed.
-- Without the right it now returns no rows instead: the dashboards show nothing pending
-- and no commission figures are exposed.

do $$
declare
  src text := pg_get_functiondef('public.pending_commission_bills()'::regprocedure);
  old_check constant text := $q$raise exception 'Your role cannot see commission invoices';$q$;
begin
  if position(old_check in src) = 0 then
    if position('return;   -- no commission right' in src) > 0 then return; end if;   -- already changed
    raise exception 'pending_commission_bills: the permission check was not found, nothing changed';
  end if;
  execute replace(src, old_check, 'return;   -- no commission right: nothing to show');
end $$;
