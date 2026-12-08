// Standalone test of 20261203210000_task_parties_visible_to_assignee.sql (PGlite). Run: node task-parties.mjs
import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'

const db = new PGlite()
const mig = fs.readFileSync(new URL('../../migrations/20261203210000_task_parties_visible_to_assignee.sql', import.meta.url), 'utf8')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS', name) } else { fail++; console.log('FAIL', name, extra) } }
const as = async (uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated`)
const names = async (t) => (await db.query(`select name from public.${t} order by name`)).rows.map((r) => r.name).join(',')

const F = '00000000-0000-0000-0000-0000000000f1', G = '00000000-0000-0000-0000-0000000000f2', OFF = '00000000-0000-0000-0000-0000000000f3'
await db.exec(`
create schema if not exists auth;
do $$ begin if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if; end $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.profiles (id uuid primary key, is_active boolean default true);
create table public.buyer_master (id uuid primary key default gen_random_uuid(), name text);
create table public.supplier_master (id uuid primary key default gen_random_uuid(), name text);
create table public.tasks (id uuid primary key default gen_random_uuid(), assigned_to uuid, buyer_id uuid, supplier_id uuid);
alter table public.buyer_master enable row level security; alter table public.supplier_master enable row level security; alter table public.tasks enable row level security;
-- the existing read rule: only for people with a Leads/Deals/master-data right (nobody here)
create policy buyer_master_select on public.buyer_master for select using (false);
create policy supplier_master_select on public.supplier_master for select using (false);
create policy tasks_select on public.tasks for select using (assigned_to = auth.uid());
grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
grant select on all tables in schema public to authenticated;
insert into public.profiles values ('${F}', true), ('${G}', true), ('${OFF}', false);
insert into public.buyer_master (name) values ('Buyer Mine'), ('Buyer Other');
insert into public.supplier_master (name) values ('Mill Mine'), ('Mill Other');
insert into public.tasks (assigned_to, buyer_id, supplier_id) values
  ('${F}', (select id from buyer_master where name='Buyer Mine'), (select id from supplier_master where name='Mill Mine')),
  ('${G}', (select id from buyer_master where name='Buyer Other'), null),
  ('${OFF}', (select id from buyer_master where name='Buyer Other'), null);
`)
await as(F); ok('before: field staff see no buyers', (await names('buyer_master')) === '')
await db.exec('reset role')
const err = await db.exec(mig).then(() => null, (e) => e.message)
ok('migration applies', !err, err)
ok('migration can be applied again', !(await db.exec(mig).then(() => null, (e) => e.message)))
await as(F)
ok('sees the buyer of their own task only', (await names('buyer_master')) === 'Buyer Mine', await names('buyer_master'))
ok('sees the supplier of their own task only', (await names('supplier_master')) === 'Mill Mine', await names('supplier_master'))
const embed = (await db.query(`select b.name from public.tasks t left join public.buyer_master b on b.id = t.buyer_id`)).rows
ok('their task resolves its buyer name', embed.length === 1 && embed[0].name === 'Buyer Mine', JSON.stringify(embed))
await as(G); ok('another person sees only their own task buyer', (await names('buyer_master')) === 'Buyer Other')
await as(OFF); ok('a switched-off account sees none', (await names('buyer_master')) === '')
await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon`)
ok('anon cannot call the check', !!(await db.query(`select public.party_on_my_task('buyer', gen_random_uuid())`).then(() => null, (e) => e.message)))
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
