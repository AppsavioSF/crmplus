-- Business units (companies) are readable only by signed-in users.
--
-- companies_select was "true" for every role, so anyone with the app's public key could read every business unit's
-- GSTIN, PAN, phone numbers, e-mail and bank accounts without signing in. The sign-in page only needs the home
-- company's name, short name and currency for its branding: public_org() returns just those three.
-- Safe to run twice.

begin;

drop policy if exists companies_select on public.companies;
create policy companies_select on public.companies
  for select to authenticated
  using (true);

drop policy if exists companies_write on public.companies;
create policy companies_write on public.companies
  for all to authenticated
  using (has_permission('settings.manage'))
  with check (has_permission('settings.manage'));

-- belt and braces: no table access at all for signed-out requests
revoke all on table public.companies from anon;

-- the branding the sign-in page shows, and nothing else
create or replace function public.public_org()
returns table (name text, short_name text, currency text)
language sql
stable
security definer
set search_path to 'public'
as $$
  select c.name, c.short_name, c.currency from companies c where c.is_home limit 1
$$;

revoke all on function public.public_org() from public;
grant execute on function public.public_org() to anon, authenticated, service_role;

commit;
