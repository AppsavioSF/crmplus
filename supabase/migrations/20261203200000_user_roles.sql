-- User roles, the Pharma ERP way: one fixed role per person, its rights set
-- once on the role, the database checks them on every request.
--
--   * profiles.role holds the person's one role.
--   * roles + role_permissions say what each role can do. They are kept here,
--     in migrations, not on a screen: nobody edits a role from the app.
--   * has_permission() / has_any_permission() now read the person's role, so
--     every existing policy and function check keeps working unchanged.
--   * Admin is a role. profiles.is_admin follows it (kept for the places that
--     still read it) and Admin holds every permission.
--   * Safety: nobody changes their own role or switches themselves off, the
--     last active Admin can't be removed, and every role or on/off change is
--     written to the audit log.
--   * New permission commission.manage: raising commission invoices and
--     recording their payments, split out of order.manage so billing and
--     dispatch can be separate jobs.
--
-- user_permissions (each person's own ticked list) is no longer read. The
-- table stays for now so nothing that still points at it breaks.

begin;

-- 1. The roles ------------------------------------------------------------

create table if not exists public.roles (
  key         text primary key,
  label       text not null,
  description text not null,
  sort_order  int  not null
);

insert into public.roles (key, label, description, sort_order) values
  ('admin',    'Admin',                 'Runs the system: users, roles, business units and settings. Can do everything.', 10),
  ('manager',  'Manager',               'Oversees the team and approves deals. Full access to the CRM, dispatch, dashboards and reports. Sees commission invoices but does not raise them. Doesn''t manage users or settings.', 20),
  ('sales',    'Sales Executive',       'Leads, Deals and Sales Confirmations, plus buyers, suppliers and counts. Can''t approve deals, change dispatches or raise commission invoices.', 30),
  ('dispatch', 'Dispatch Coordinator',  'Sends confirmations and records every dispatch, cancel, return and merge. Keeps transporters, job processes and delivery tasks.', 40),
  ('billing',  'Billing & Collections', 'Commission invoices, payments and collection tasks. Sees dispatches, confirmations and deals but changes none of them.', 50),
  ('field',    'Field Staff',           'Only the tasks assigned to them: deliver invoices and samples, collect payments and cheques, monthly visits.', 60),
  ('readonly', 'Read-only',             'Sees everything, changes nothing. For partners, a CA or an auditor.', 70)
on conflict (key) do update set label = excluded.label, description = excluded.description, sort_order = excluded.sort_order;

insert into public.permission_catalogue (key, label, group_name, hint, dangerous, sort_order) values
  ('commission.manage', 'Raise commission invoices and record payments', 'Money',
   'Create, edit, send and cancel commission invoices, and record or remove their payments.', false, 54)
on conflict (key) do nothing;

create table if not exists public.role_permissions (
  role       text not null references public.roles(key) on delete cascade,
  permission text not null references public.permission_catalogue(key) on delete cascade,
  primary key (role, permission)
);

delete from public.role_permissions;

-- Manager: everything except users, settings and raising commission invoices.
insert into public.role_permissions (role, permission)
select 'manager', key from public.permission_catalogue
where key not in ('user.manage', 'settings.manage', 'commission.manage');

insert into public.role_permissions (role, permission)
select r.role, p
from (values
  ('sales', array[
    'deal.read', 'deal.create', 'deal.edit', 'deal.mark_lost',
    'lead.manage', 'lead.qualify',
    'sc.read', 'sc.manage', 'order.read',
    'buyer.manage', 'mill.manage', 'article.manage',
    'transport.read', 'jobprocess.read',
    'document.read', 'document.upload',
    'money.read', 'quote.read', 'quote.manage',
    'task.work', 'message.send']),
  ('dispatch', array[
    'deal.read', 'sc.read', 'sc.manage', 'order.read', 'order.manage',
    'buyer.manage', 'mill.manage', 'article.manage',
    'transport.read', 'transport.manage', 'jobprocess.read', 'jobprocess.manage',
    'document.read', 'document.upload', 'money.read', 'quote.read',
    'task.read', 'task.manage', 'task.work', 'message.send', 'message.view']),
  ('billing', array[
    'deal.read', 'sc.read', 'order.read', 'commission.manage',
    'report.view', 'md_contact.view',
    'transport.read', 'jobprocess.read',
    'document.read', 'document.upload', 'money.read', 'quote.read',
    'task.read', 'task.manage', 'task.work', 'message.send', 'message.view']),
  ('field', array['task.work']),
  ('readonly', array[
    'deal.read', 'sc.read', 'order.read', 'transport.read', 'jobprocess.read',
    'document.read', 'money.read', 'quote.read', 'report.view',
    'task.read', 'message.view', 'audit.view'])
) as r(role, perms), unnest(r.perms) as p;

alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;
drop policy if exists roles_read on public.roles;
create policy roles_read on public.roles for select to authenticated using (true);
drop policy if exists role_permissions_read on public.role_permissions;
create policy role_permissions_read on public.role_permissions for select to authenticated using (true);
revoke all on public.roles, public.role_permissions from anon;
revoke insert, update, delete, truncate on public.roles, public.role_permissions from authenticated;
grant select on public.roles, public.role_permissions to authenticated;

-- 2. Each person's role -----------------------------------------------------

alter table public.profiles add column if not exists role text;

-- Existing people: the profile they were set up from decides their role.
update public.profiles set role = case
    when is_admin then 'admin'
    when profile_template = 'sales' then 'sales'
    when profile_template = 'ops' then 'dispatch'
    when profile_template = 'accounts' then 'billing'
    when profile_template = 'management' then 'manager'
    when profile_template = 'field' then 'field'
    else 'readonly'
  end
where role is null;

-- A new account starts with the least access until an Admin picks its role.
alter table public.profiles alter column role set default 'field';
alter table public.profiles alter column role set not null;
alter table public.profiles drop constraint if exists profiles_role_fkey;
alter table public.profiles add constraint profiles_role_fkey foreign key (role) references public.roles(key);

-- 3. Permission checks read the role ---------------------------------------

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid() and is_active), false);
$$;

create or replace function public.has_permission(perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active
      and (p.role = 'admin'
           or exists (select 1 from public.role_permissions rp where rp.role = p.role and rp.permission = perm))
  );
$$;

create or replace function public.has_any_permission(perms text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active
      and (p.role = 'admin'
           or exists (select 1 from public.role_permissions rp where rp.role = p.role and rp.permission = any(perms)))
  );
$$;

-- The very first account is the Admin; every later one starts as Field Staff.
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  is_first_user boolean;
begin
  select not exists (select 1 from public.profiles) into is_first_user;
  insert into public.profiles (id, email, name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when is_first_user then 'admin' else 'field' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- 4. Safety on accounts -----------------------------------------------------

create or replace function public.profiles_role_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.is_admin := (new.role = 'admin');
  if tg_op = 'UPDATE' then
    if auth.uid() is not null and auth.uid() = old.id
       and (new.role is distinct from old.role or new.is_active is distinct from old.is_active) then
      raise exception 'You can''t change your own role or switch off your own account. Ask another Admin.';
    end if;
    if old.role = 'admin' and old.is_active and not (new.role = 'admin' and new.is_active)
       and not exists (select 1 from public.profiles where id <> old.id and role = 'admin' and is_active) then
      raise exception 'This is the last active Admin. Make someone else an Admin first.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_role_guard on public.profiles;
create trigger profiles_role_guard before insert or update on public.profiles
  for each row execute function public.profiles_role_guard();

create or replace function public.profiles_role_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  who text := (select name from public.profiles where id = auth.uid());
begin
  if new.role is distinct from old.role then
    insert into public.audit_log (actor_id, actor_name, entity, entity_id, action, detail)
    values (auth.uid(), who, 'user', new.id::text, 'Changed role',
            format('%s: %s -> %s', new.name,
                   (select label from public.roles where key = old.role),
                   (select label from public.roles where key = new.role)));
  end if;
  if new.is_active is distinct from old.is_active then
    insert into public.audit_log (actor_id, actor_name, entity, entity_id, action, detail)
    values (auth.uid(), who, 'user', new.id::text,
            case when new.is_active then 'Switched on account' else 'Switched off account' end, new.name);
  end if;
  return null;
end;
$$;

drop trigger if exists profiles_role_audit on public.profiles;
create trigger profiles_role_audit after update on public.profiles
  for each row execute function public.profiles_role_audit();

-- A person editing their own profile can't touch their role either.
drop policy if exists profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles for update
  using (id = auth.uid())
  with check (
    id = auth.uid()
    and role = (select p.role from public.profiles p where p.id = auth.uid())
    and is_active = (select p.is_active from public.profiles p where p.id = auth.uid())
  );

revoke execute on function public.profiles_role_guard(), public.profiles_role_audit() from public, anon, authenticated;

-- 5. Commission invoices need commission.manage ----------------------------

do $$
declare
  r record;
  src text;
  old_check constant text := $q$if not has_permission('order.manage') then raise exception 'You need the "Create and manage orders" permission'; end if;$q$;
  new_check constant text := $q$if not has_permission('commission.manage') then raise exception 'Your role can''t change commission invoices or their payments.'; end if;$q$;
begin
  for r in
    select p.oid, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('cancel_commission_invoice', 'create_commission_invoice', 'delete_commission_payment',
                        'record_commission_payment', 'set_commission_invoice_pdf', 'set_commission_invoice_status',
                        'update_commission_invoice_details')
  loop
    src := pg_get_functiondef(r.oid);
    continue when position(new_check in src) > 0;   -- already changed (migration run before)
    if position(old_check in src) = 0 then
      raise exception '%: the order.manage check was not found, nothing changed', r.proname;
    end if;
    src := replace(src, old_check, new_check);
    if position('order.manage' in src) > 0 then
      raise exception '%: still mentions order.manage after the change', r.proname;
    end if;
    execute src;
  end loop;
end $$;

alter policy commission_invoices_storage_insert on storage.objects
  with check (bucket_id = 'commission-invoices' and public.has_permission('commission.manage'));
alter policy commission_invoices_storage_update on storage.objects
  using (bucket_id = 'commission-invoices' and public.has_permission('commission.manage'))
  with check (bucket_id = 'commission-invoices' and public.has_permission('commission.manage'));
alter policy commission_invoices_storage_delete on storage.objects
  using (bucket_id = 'commission-invoices' and public.has_permission('commission.manage'));

commit;
