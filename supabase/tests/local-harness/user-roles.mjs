// Standalone test of 20261203200000_user_roles.sql in an in-memory PostgreSQL (PGlite).
// Stand-in tables mirror the live columns the migration touches; the seven commission
// functions are stand-ins carrying the exact permission line the live ones have.
// Run: node user-roles.mjs
import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'

const db = new PGlite()
const mig = fs.readFileSync(new URL('../../migrations/20261203200000_user_roles.sql', import.meta.url), 'utf8')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS', name) } else { fail++; console.log('FAIL', name, extra) } }
const q = async (sql) => (await db.query(sql)).rows
const one = async (sql) => Object.values((await q(sql))[0] ?? {})[0]
const as = async (uid) => db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false)`)
const fails = async (sql) => { try { await db.exec(sql); return null } catch (e) { return String(e.message).split('\n')[0] } }

const U = { admin: '00000000-0000-0000-0000-0000000000a1', admin2: '00000000-0000-0000-0000-0000000000a2', ops: '00000000-0000-0000-0000-0000000000b1',
  acc: '00000000-0000-0000-0000-0000000000c1', mgmt: '00000000-0000-0000-0000-0000000000d1', custom: '00000000-0000-0000-0000-0000000000e1' }

const PERMS = ['article.manage','audit.view','buyer.manage','closeout.edit','commission.edit','deal.approve','deal.create','deal.edit','deal.mark_lost','deal.read',
  'deal.reassign','document.delete','document.read','document.upload','invoice.edit','jobprocess.manage','jobprocess.read','lead.manage','lead.qualify','md_contact.view',
  'message.send','message.view','mill.manage','money.read','order.manage','order.read','quote.manage','quote.read','report.export','report.view','sc.manage','sc.read',
  'settings.manage','stage.move_back','stage.move.lead','stage.move.closed','task.manage','task.read','task.work','transport.manage','transport.read','user.manage']

const fnNames = ['cancel_commission_invoice','create_commission_invoice','delete_commission_payment','record_commission_payment','set_commission_invoice_pdf','set_commission_invoice_status','update_commission_invoice_details']

await db.exec(`
create schema if not exists auth; create schema if not exists storage;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
end $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

create table public.profiles (id uuid primary key, email text, name text, job_title text, is_admin boolean not null default false, is_active boolean not null default true,
  must_change_password boolean default false, profile_template text, last_login_at timestamptz, created_by uuid, created_at timestamptz default now(), updated_at timestamptz,
  department text, staff_type text);
alter table public.profiles enable row level security;
create policy profiles_self_update on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy profiles_select_authenticated on public.profiles for select using (true);
create table public.permission_catalogue (key text primary key, label text not null, group_name text not null, hint text not null default '', dangerous boolean not null default false, sort_order int not null default 0);
create table public.user_permissions (user_id uuid, permission text, granted_by uuid);
create table public.audit_log (id bigint generated always as identity primary key, at timestamptz not null default now(), actor_id uuid, actor_name text, entity text not null, entity_id text, action text not null, detail text, ip text);
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid() and is_active), false) $$;
create function public.has_permission(perm text) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (select 1 from public.user_permissions up join public.profiles p on p.id = up.user_id where up.user_id = auth.uid() and up.permission = perm and p.is_active) $$;
create function public.has_any_permission(perms text[]) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (select 1 from public.user_permissions up join public.profiles p on p.id = up.user_id where up.user_id = auth.uid() and up.permission = any(perms) and p.is_active) $$;
create function public.handle_new_auth_user() returns trigger language plpgsql as $$ begin return new; end $$;

create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create policy commission_invoices_storage_insert on storage.objects for insert to authenticated with check (bucket_id = 'commission-invoices' and public.has_permission('order.manage'));
create policy commission_invoices_storage_update on storage.objects for update to authenticated using (bucket_id = 'commission-invoices' and public.has_permission('order.manage')) with check (bucket_id = 'commission-invoices' and public.has_permission('order.manage'));
create policy commission_invoices_storage_delete on storage.objects for delete to authenticated using (bucket_id = 'commission-invoices' and public.has_permission('order.manage'));
`)
await db.exec(`insert into public.permission_catalogue (key, label, group_name) values ${PERMS.map((k) => `('${k}', '${k}', 'G')`).join(',')}`)
for (const f of fnNames) {
  // same line, same CRLF line endings as the live definitions
  await db.exec(`create function public.${f}() returns text language plpgsql security definer set search_path = public as $fn$\r\nbegin\r\n  if not has_permission('order.manage') then raise exception 'You need the "Create and manage orders" permission'; end if;\r\n  return 'done';\r\nend;\r\n$fn$`)
}
await db.exec(`insert into public.profiles (id, name, is_admin, profile_template) values
  ('${U.admin}', 'Admin One', true, null), ('${U.ops}', 'Ops One', false, 'ops'), ('${U.acc}', 'Acc One', false, 'accounts'),
  ('${U.mgmt}', 'Mgmt One', false, 'management'), ('${U.custom}', 'Custom One', false, 'custom');
  insert into public.user_permissions (user_id, permission) values ('${U.ops}', 'deal.read'), ('${U.ops}', 'user.manage');`)

// --- apply ------------------------------------------------------------------
const err = await fails(mig)
ok('migration applies', !err, err)
const err2 = await fails(mig)
ok('migration can be applied a second time', !err2, err2)

// --- backfill ---------------------------------------------------------------
const roles = Object.fromEntries((await q('select id, role, is_admin from profiles')).map((r) => [r.id, r]))
ok('admin -> Admin', roles[U.admin].role === 'admin' && roles[U.admin].is_admin)
ok('ops template -> Dispatch Coordinator', roles[U.ops].role === 'dispatch')
ok('accounts template -> Billing and Collections', roles[U.acc].role === 'billing')
ok('management template -> Manager', roles[U.mgmt].role === 'manager')
ok('custom/none -> Read-only', roles[U.custom].role === 'readonly')
ok('seven roles', (await one('select count(*)::int from roles')) === 7)

// --- permissions come from the role ----------------------------------------
const can = async (uid, p) => { await as(uid); return await one(`select public.has_permission('${p}')`) }
ok('own ticked user.manage no longer counts', !(await can(U.ops, 'user.manage')))
ok('dispatch can manage orders', await can(U.ops, 'order.manage'))
ok('dispatch cannot raise commission invoices', !(await can(U.ops, 'commission.manage')))
ok('billing can raise commission invoices', await can(U.acc, 'commission.manage'))
ok('billing only reads orders', (await can(U.acc, 'order.read')) && !(await can(U.acc, 'order.manage')))
ok('manager approves deals', await can(U.mgmt, 'deal.approve'))
ok('manager cannot manage users or settings', !(await can(U.mgmt, 'user.manage')) && !(await can(U.mgmt, 'settings.manage')))
ok('read-only reads but changes nothing', (await can(U.custom, 'deal.read')) && !(await can(U.custom, 'deal.edit')) && !(await can(U.custom, 'order.manage')))
ok('admin holds a permission no role lists', await can(U.admin, 'user.manage'))
await as(U.ops); ok('has_any_permission reads the role', await one(`select public.has_any_permission(array['x.none','order.manage'])`))
await as(U.ops); ok('is_admin false for dispatch', !(await one('select public.is_admin()')))
await as(U.admin); ok('is_admin true for admin', await one('select public.is_admin()'))
await as(null); ok('signed out: nothing', !(await one(`select public.has_permission('deal.read')`)))
const sales = await q(`select permission from role_permissions where role = 'sales'`)
ok('sales cannot approve or bill', !sales.some((r) => ['deal.approve', 'order.manage', 'commission.manage'].includes(r.permission)))
ok('field staff only works tasks', (await one(`select string_agg(permission, ',') from role_permissions where role = 'field'`)) === 'task.work')

// --- switched-off account ---------------------------------------------------
await as(null); await db.exec(`update profiles set is_active = false where id = '${U.acc}'`)
ok('switched-off account holds nothing', !(await can(U.acc, 'commission.manage')))
await as(null); await db.exec(`update profiles set is_active = true where id = '${U.acc}'`)

// --- commission functions ---------------------------------------------------
for (const f of fnNames) {
  const src = await one(`select pg_get_functiondef('public.${f}'::regproc)`)
  ok(`${f} checks commission.manage`, src.includes(`has_permission('commission.manage')`) && !src.includes('order.manage'))
}
await as(U.ops); ok('dispatch refused by create_commission_invoice', /Your role can't change commission invoices/.test(await fails('select public.create_commission_invoice()') ?? ''))
await as(U.acc); ok('billing allowed by create_commission_invoice', (await fails('select public.create_commission_invoice()')) === null)
const pol = await q(`select policyname, coalesce(qual,'') || coalesce(with_check,'') b from pg_policies where schemaname = 'storage'`)
ok('commission PDF storage writes need commission.manage', pol.every((p) => p.b.includes('commission.manage') && !p.b.includes('order.manage')))

// --- safety on accounts -----------------------------------------------------
await as(U.admin)
ok('admin cannot change own role', /can't change your own role/.test(await fails(`update profiles set role = 'manager' where id = '${U.admin}'`) ?? ''))
ok('admin cannot switch self off', /can't change your own role/.test(await fails(`update profiles set is_active = false where id = '${U.admin}'`) ?? ''))
ok('admin can rename self', (await fails(`update profiles set name = 'Admin Renamed' where id = '${U.admin}'`)) === null)
ok('admin can change another role', (await fails(`update profiles set role = 'sales' where id = '${U.custom}'`)) === null)
ok('is_admin follows the role', (await one(`select is_admin from profiles where id = '${U.custom}'`)) === false)
await db.exec(`insert into profiles (id, name, role) values ('${U.admin2}', 'Admin Two', 'admin')`)
ok('new admin row gets is_admin', await one(`select is_admin from profiles where id = '${U.admin2}'`))
ok('one admin can demote another while one stays', (await fails(`update profiles set role = 'manager' where id = '${U.admin2}'`)) === null)
await as(null)
ok('last active admin cannot be demoted', /last active Admin/.test(await fails(`update profiles set role = 'manager' where id = '${U.admin}'`) ?? ''))
ok('last active admin cannot be switched off', /last active Admin/.test(await fails(`update profiles set is_active = false where id = '${U.admin}'`) ?? ''))
ok('is_admin cannot be set by hand', (await fails(`update profiles set is_admin = true where id = '${U.ops}'`)) === null && (await one(`select is_admin from profiles where id = '${U.ops}'`)) === false)
ok('unknown role refused', !!(await fails(`update profiles set role = 'boss' where id = '${U.ops}'`)))
ok('new account defaults to Field Staff', (await fails(`insert into profiles (id, name) values (gen_random_uuid(), 'Newbie')`)) === null && (await one(`select role from profiles where name = 'Newbie'`)) === 'field')

// self-update through RLS as a normal signed-in person
await db.exec(`grant select, update on public.profiles to authenticated; grant select on public.roles, public.role_permissions to authenticated; grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated`)
await as(U.ops); await db.exec('set role authenticated')
{ const m = await fails(`update profiles set role = 'admin' where id = '${U.ops}'`); ok('a person cannot promote themselves', /can't change your own role|row-level security/.test(m ?? ''), m) }
ok('a person can still change their own name', (await fails(`update profiles set name = 'Ops Renamed' where id = '${U.ops}'`)) === null && (await one(`select name from profiles where id = '${U.ops}'`)) === 'Ops Renamed')
ok('roles cannot be edited from the app', !!(await fails(`insert into role_permissions values ('field', 'deal.read')`)))
await db.exec('reset role')

// --- audit ------------------------------------------------------------------
const log = await q(`select action, detail, actor_name from audit_log order by id`)
ok('role change is logged', log.some((r) => r.action === 'Changed role' && /Custom One: Read-only -> Sales Executive/.test(r.detail) && r.actor_name === 'Admin Renamed'), JSON.stringify(log))
ok('switch off is logged', log.some((r) => r.action === 'Switched off account'))
ok('a refused change logs nothing', !log.some((r) => /Admin Renamed: Admin ->/.test(r.detail ?? '')))

// --- Business Units read (20261209110000) -----------------------------------
await db.exec(`create table public.companies (id uuid primary key default gen_random_uuid(), name text, bank_account_1 text);
  alter table public.companies enable row level security;
  create policy companies_select on public.companies for select to authenticated using (true);
  insert into public.companies (name, bank_account_1) values ('Home Unit', 'ACC-1');
  grant select on public.companies to authenticated`)
{ const e = await fails(fs.readFileSync(new URL('../../migrations/20261209110000_business_units_read_by_role.sql', import.meta.url), 'utf8')); ok('business units migration applies', !e, e) }
const newbie = await one(`select id from profiles where name = 'Newbie'`)
const sees = async (uid) => { await as(uid); await db.exec('set role authenticated'); const n = Number(await one('select count(*) from public.companies')); await db.exec('reset role'); return n }
ok('Field Staff cannot read business units', (await sees(newbie)) === 0)
ok('Dispatch Coordinator can read business units', (await sees(U.ops)) === 1)
ok('Billing and Collections can read business units', (await sees(U.acc)) === 1)
ok('Admin can read business units', (await sees(U.admin)) === 1)
await as(null)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
