-- Business Units (companies) hold bank accounts, PAN and GST. Until now every signed-in
-- person could read them. Now: any role with deal access (Manager, Sales, Dispatch,
-- Billing and Collections, Read-only), people who manage settings, and Admin.
-- Field Staff lose access; none of their screens read this table.
-- Database functions that need a business unit (numbering, invoices, letters) run with
-- the owner's rights, so they are not affected.

drop policy if exists companies_select on public.companies;
create policy companies_select on public.companies
  for select to authenticated
  using (public.has_permission('deal.read') or public.has_permission('settings.manage'));
