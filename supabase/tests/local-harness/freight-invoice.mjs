// Standalone test of 20261202100000_freight_task_from_transport_invoice.sql in an in-memory PostgreSQL (PGlite).
// Stand-in tables mirror the live schema (the columns the migration touches). Run: node freight-invoice.mjs
import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'

const db = new PGlite()
const mig = fs.readFileSync(new URL('../../migrations/20261202100000_freight_task_from_transport_invoice.sql', import.meta.url), 'utf8')
const mig2 = fs.readFileSync(new URL('../../migrations/20261202110000_freight_dispatch_match_invoice_name.sql', import.meta.url), 'utf8')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS', name) } else { fail++; console.log('FAIL', name, extra) } }
const q = async (sql) => (await db.query(sql)).rows
const as = async (uid) => db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false)`)
const fails = async (sql) => { try { await db.exec(sql); return null } catch (e) { return String(e.message).split('\n')[0] } }
const J = (o) => JSON.stringify(o).replace(/'/g, "''")

await db.exec(`
create schema if not exists auth;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
end $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

create table public.profiles (id uuid primary key default gen_random_uuid(), name text, is_admin boolean default false, is_active boolean default true);
create table public.user_permissions (user_id uuid, permission text);
create function public.has_permission(p text) returns boolean language sql stable security definer as $$
  select coalesce((select is_admin from profiles where id = auth.uid()), false) or exists (select 1 from user_permissions where user_id = auth.uid() and permission = p) $$;

create table public.buyer_master (id uuid primary key default gen_random_uuid(), name text, messenger_id uuid);
create function public.default_task_assignee(p_buyer uuid) returns uuid language sql stable security definer as $$
  select b.messenger_id from buyer_master b join profiles p on p.id = b.messenger_id and p.is_active where b.id = p_buyer $$;
create table public.task_types (key text primary key, default_due_days int);
insert into task_types values ('freight_bill_check', 5), ('mill_invoice_delivery', 2);

create table public.tasks (id uuid primary key default gen_random_uuid(), task_no text, task_type text not null, title text not null check (btrim(title) <> ''),
  status text not null default 'todo', priority text not null default 'normal', due_date date not null default current_date, start_date date not null default current_date,
  assigned_to uuid, accounts_staff_id uuid, buyer_id uuid, supplier_id uuid, order_id uuid, dispatch_id uuid, commission_invoice_id uuid, transporter_id uuid, source_task_id uuid,
  amount numeric not null default 0 check (amount >= 0), amount_collected numeric not null default 0, details jsonb not null default '{}',
  dedupe_key text, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index tasks_dedupe_key_key on public.tasks (dedupe_key);
create sequence task_seq;
create table public.task_events (id bigserial primary key, task_id uuid, kind text check (kind in ('created','assigned','status','comment','check_in','check_out','payment','proof','message','escalation','reminder','system')),
  from_value text, to_value text, note text, data jsonb, dedupe_key text, created_by uuid);
create unique index task_events_dedupe on task_events (dedupe_key) where dedupe_key is not null;
create function public.task_log(p_task uuid, p_kind text, p_from text, p_to text, p_note text, p_data jsonb default null, p_dedupe text default null) returns void
language plpgsql security definer as $$ begin
  insert into task_events (task_id, kind, from_value, to_value, note, data, dedupe_key, created_by) values (p_task, p_kind, p_from, p_to, p_note, p_data, p_dedupe, auth.uid())
  on conflict (dedupe_key) where dedupe_key is not null do nothing; end $$;

-- as in production: only people who manage tasks may set the assignment; "system" (no signed-in user) skips the rules
create function public.task_guard() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare problem text; staff boolean := auth.uid() is not null and public.has_permission('task.manage'); system boolean := auth.uid() is null;
begin
  new.title := btrim(new.title);
  if tg_op = 'INSERT' then
    new.task_no := 'TASK-T-' || lpad(nextval('public.task_seq')::text, 4, '0');
    if not system then new.created_by := auth.uid(); end if;
    if not system and not staff and new.assigned_to is distinct from auth.uid() then raise exception 'You can only create tasks assigned to yourself'; end if;
  else
    new.task_no := old.task_no;
    if not system and not staff then
      if new.title is distinct from old.title or new.amount is distinct from old.amount or new.dispatch_id is distinct from old.dispatch_id or new.order_id is distinct from old.order_id
         or new.transporter_id is distinct from old.transporter_id or new.assigned_to is distinct from old.assigned_to then
        raise exception 'Your account can update the status, notes and details of a task, not its assignment or amounts';
      end if;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $function$;
create trigger trg_task_guard before insert or update on public.tasks for each row execute function public.task_guard();
create function public.task_defaults() returns trigger language plpgsql as $$ declare m uuid; begin
  if new.buyer_id is not null and (tg_op = 'INSERT' or new.buyer_id is distinct from old.buyer_id) then
    m := public.default_task_assignee(new.buyer_id);
    if m is not null and (tg_op = 'UPDATE' or new.assigned_to is null) then new.assigned_to := m; end if;
  end if; return new; end $$;
create trigger trg_task_defaults before insert or update on public.tasks for each row execute function public.task_defaults();

create table public.orders (id uuid primary key default gen_random_uuid(), order_no text, buyer_id uuid, supplier_id uuid);
create table public.order_transports (id uuid primary key default gen_random_uuid(), transporter_id uuid);
create table public.order_dispatches (id uuid primary key default gen_random_uuid(), order_id uuid, mill_invoice_no text, mill_invoice_date date,
  transporter_invoice_no text, transporter_invoice_amount numeric, transport_id uuid);
create function public.dispatch_tasks() returns trigger language plpgsql as $$ begin return null; end $$;
create trigger trg_dispatch_tasks after insert or update on public.order_dispatches for each row execute function public.dispatch_tasks();

create table public.board_snapshots (board_id text primary key, board_key text, name text, columns jsonb);
create table public.board_items (board_id text, item_id text, name text, created_at timestamptz default now(), updated_at timestamptz default now(), values jsonb default '{}', primary key (board_id, item_id));
`)

// ---- fixtures
const id = async (sql) => (await q(sql))[0].id
const admin = await id(`insert into profiles(name,is_admin) values ('Admin', true) returning id`)
const clerk = await id(`insert into profiles(name) values ('Clerk') returning id`)
await db.exec(`insert into user_permissions values ('${clerk}', 'order.manage')`)
const nobody = await id(`insert into profiles(name) values ('Nobody') returning id`)
const M1 = await id(`insert into profiles(name) values ('Messenger One') returning id`)
const BA = await id(`insert into buyer_master(name, messenger_id) values ('Alpha Textiles', '${M1}') returning id`)
const BB = await id(`insert into buyer_master(name) values ('Beta Mills') returning id`)

await db.exec(`
insert into board_snapshots values
 ('5027015093', 'transport_invoice', 'Transport Invoice', '${J([
   { id: 'name', title: 'Name', type: 'name' }, { id: 'f_total', title: 'Total Amount', type: 'formula' },
   { id: 'r_buyer', title: 'Buyer/to', type: 'board_relation' }, { id: 'r_link', title: 'link to Kaarthika Transport Freight Invoice', type: 'board_relation' } ])}'),
 ('5027269319', null, 'Kaarthika Transport Freight Invoice', '${J([ { id: 'name', title: 'Name', type: 'name' }, { id: 'r_inv', title: 'Transport Invoice', type: 'board_relation' } ])}');
insert into board_items (board_id, item_id, name, created_at, values) values
 ('5027015093', 'app-5',  'TI - 023', now() - interval '9 days', '${J({ f_total: { text: '1,500' }, r_buyer: { text: 'ALPHA  textiles', ids: ['bs-1'] } })}'),
 ('5027015093', 'app-7',  'TI - 024', now() - interval '8 days', '{}'),
 ('5027015093', 'app-9',  'TI - 025', now() - interval '7 days', '{}'),
 ('5027015093', 'app-18', 'TI - 029', now() - interval '6 days', '${J({ r_link: { text: 'Check freight bill TI - 029 (ORD-3)', ids: ['task-old'] } })}'),
 ('5027015093', '111',    'TI - 001', now() - interval '90 days', '{}'),
 ('5027269319', 'app-6',  'TI - 023 - Transport Task', now() - interval '9 days', '${J({ r_inv: { text: 'TI - 023', ids: ['app-5'] } })}'),
 ('5027269319', 'app-8',  'TI - 024 - Transport Task', now() - interval '8 days', '${J({ r_inv: { text: 'TI - 024', ids: ['app-7'] } })}'),
 ('5027269319', 'app-99', 'TI - 099 - Transport Task', now() - interval '5 days', '${J({ r_inv: { text: 'x', ids: ['app-404'] } })}'),
 ('5027269319', '2638055910', 'New Invoice - Transport Task', '2026-03-24', '${J({ r_inv: { text: '' } })}'),
 ('5027269319', '500', 'TI - 001 - Transport Task', '2026-03-20', '${J({ r_inv: { text: 'TI - 001', ids: ['111'] } })}');
-- the one freight task that exists in production: typed against Transport Invoice TI - 029
insert into tasks (task_type, title, buyer_id, amount, details, dedupe_key) values
 ('freight_bill_check', 'Check freight bill TI - 029 (ORD-3)', '${BA}', 920, '${J({ bill_no: 'TI - 029', check_status: 'outstanding', transport_invoice: 'TI - 029' })}', 'freight:old');
`)

// ---- run the migration (twice: it must be re-runnable)
let err = await fails(mig); ok('migration runs', err === null, err)
const report = await q(`select kind, ref, detail from _freight_report order by kind, ref`)
const rk = (k) => report.filter((r) => r.kind === k)
err = await fails(mig); ok('migration runs a second time', err === null, err)
err = await fails(mig2); ok('dispatch-match migration runs', err === null, err)
err = await fails(mig2); ok('dispatch-match migration runs a second time', err === null, err)
ok('the guard now has the system switch', (await q(`select position('app.system_task' in pg_get_functiondef('public.task_guard()'::regprocedure)) > 0 as p`))[0].p)

// ---- backfill
const t23 = (await q(`select * from tasks where transport_invoice_item_id = 'app-5'`))[0]
const t24 = (await q(`select * from tasks where transport_invoice_item_id = 'app-7'`))[0]
const t29 = (await q(`select * from tasks where transport_invoice_item_id = 'app-18'`))[0]
ok('TI-023 (app-made row, valid invoice) got a task', !!t23 && t23.title === 'TI - 023 - Transport Task' && t23.details.bill_no === 'TI - 023', JSON.stringify(t23))
ok('its buyer matched by normalized name (Buyer/to "ALPHA  textiles"), Person = the buyer\'s Messenger, amount from Total Amount', t23?.buyer_id === BA && t23?.assigned_to === M1 && Number(t23?.amount) === 1500, JSON.stringify(t23))
ok('a matched buyer with a Messenger is not flagged', t23 && t23.details.needs_assignment === undefined)
ok('TI-024 (no Buyer/to) is created without buyer or Person and flagged for manual assignment', !!t24 && t24.buyer_id === null && t24.assigned_to === null && t24.details.needs_assignment === true && /No buyer matched/.test(t24.details.needs_assignment_reason), JSON.stringify(t24))
ok('the flag is logged on the task', (await q(`select count(*)::int n from task_events where task_id = '${t24?.id}' and note like 'Assign a buyer%'`))[0].n === 1)
ok('the existing freight task typed against TI - 029 is linked, not duplicated', t29 && t29.title === 'Check freight bill TI - 029 (ORD-3)' && (await q(`select count(*)::int n from tasks where task_type='freight_bill_check'`))[0].n === 3)
ok('the invoice link cell points at the task (task-<uuid>) with the task title',
  (await q(`select values->'r_link'->'ids'->>0 as i, values->'r_link'->>'text' as t from board_items where item_id='app-5'`))[0].i === 'task-' + t23?.id)
ok('report: 2 tasks created, 1 existing task linked', rk('summary_created')[0]?.ref === '2' && rk('summary_linked')[0]?.ref === '1', JSON.stringify(report))
ok('report: the app-made row with no valid invoice is listed, not migrated', rk('not_migrated_no_invoice').length === 1 && rk('not_migrated_no_invoice')[0].ref === 'app-99')
ok('report: the monday-imported row without an invoice link is listed as unmatched', rk('archived_unmatched').length === 1 && rk('archived_unmatched')[0].ref === '2638055910')
ok('report: the other monday-imported row stays archive (1 with a valid link)', rk('summary_archived')[0]?.ref === '1')
ok('report: flagged tasks are listed for manual assignment', rk('needs_assignment').length === 1 && rk('needs_assignment')[0].ref === t24?.task_no, JSON.stringify(rk('needs_assignment')))
ok('the old freight rows are untouched (archive)', (await q(`select count(*)::int n from board_items where board_id='5027269319'`))[0].n === 5)
const before = (await q(`select count(*)::int n from tasks`))[0].n
await db.exec(mig)
await db.exec(mig2)   // migrations are applied in order: 20261202100000 then 20261202110000
ok('running the backfill again creates nothing', (await q(`select count(*)::int n from tasks`))[0].n === before)

// ---- the function, as the people who raise invoices
await db.exec(`insert into board_items (board_id, item_id, name, values) values
  ('5027015093', 'app-20', 'TI - 031', '{}'), ('5027015093', 'app-21', 'KT-77', '{}'), ('5027015093', 'app-22', 'TI - 032', '{}')`)
await as(clerk)
const r1 = (await q(`select public.freight_task_for_invoice('app-20', 'TI - 031', 4200, 'alpha textiles') as r`))[0].r
ok('an order.manage user (not a task manager) can create the invoice\'s task', r1.how === 'created' && /Transport Task/.test(r1.title), JSON.stringify(r1))
const t31 = (await q(`select * from tasks where transport_invoice_item_id = 'app-20'`))[0]
ok('it carries buyer, Person, amount, due date and the Outstanding check', t31.buyer_id === BA && t31.assigned_to === M1 && Number(t31.amount) === 4200 && t31.details.check_status === 'outstanding' && !!t31.due_date, JSON.stringify(t31))
ok('the creating user is recorded', t31.created_by === clerk)
const r2 = (await q(`select public.freight_task_for_invoice('app-20', 'TI - 031', 4200, 'alpha textiles') as r`))[0].r
ok('calling it again returns the same task and creates no duplicate', r2.task_id === r1.task_id && r2.how === 'existing' && (await q(`select count(*)::int n from tasks where transport_invoice_item_id = 'app-20'`))[0].n === 1)
const r3 = (await q(`select public.freight_task_for_invoice('app-22', 'TI - 032', 0, 'Beta Mills') as r`))[0].r
ok('a buyer without a Messenger is created and flagged', r3.needs_assignment === true && (await q(`select buyer_id from tasks where transport_invoice_item_id='app-22'`))[0].buyer_id === BB)
ok('an unknown invoice is refused', /not found/.test(await fails(`select public.freight_task_for_invoice('app-404')`) ?? ''))
await as(nobody)
ok('a user with no permission is refused', /permission/.test(await fails(`select public.freight_task_for_invoice('app-20')`) ?? ''))
await as(clerk)

// ---- both workflows, no duplicates
// the dispatch path: the same bill number as an invoice that already has a task
const O1 = await id(`insert into orders(order_no, buyer_id) values ('ORD-9', '${BA}') returning id`)
const before2 = (await q(`select count(*)::int n from tasks where task_type = 'freight_bill_check'`))[0].n
const D1 = await id(`insert into order_dispatches(order_id, transporter_invoice_no, transporter_invoice_amount) values ('${O1}', 'ti-031', 4200) returning id`)
ok('a dispatch with the same bill no. as an invoice with a task raises no second freight task', (await q(`select count(*)::int n from tasks where task_type = 'freight_bill_check'`))[0].n === before2)
ok('the invoice\'s task gets the dispatch and order linked', (await q(`select dispatch_id, order_id from tasks where transport_invoice_item_id = 'app-20'`))[0].dispatch_id === D1)
const D2 = await id(`insert into order_dispatches(order_id, transporter_invoice_no, transporter_invoice_amount) values ('${O1}', 'KT-77', 700) returning id`)
const dtask = (await q(`select * from tasks where dedupe_key = 'freight:${D2}'`))[0]
ok('a dispatch with a new bill no. still raises its own freight task', !!dtask && dtask.title.startsWith('Check freight bill KT-77') && Number(dtask.amount) === 700, JSON.stringify(dtask))
const r4 = (await q(`select public.freight_task_for_invoice('app-21', 'KT-77', 700, 'Beta Mills') as r`))[0].r
ok('the invoice with that bill no. later takes over the dispatch\'s task instead of making another', r4.how === 'dispatch_task' && r4.task_id === dtask.id, JSON.stringify(r4))
ok('and still only one task for KT-77', (await q(`select count(*)::int n from tasks where public.freight_norm(details->>'bill_no') = 'kt77'`))[0].n === 1)
// the bill no. of an invoice's task was edited by hand: a dispatch carrying the invoice's name still finds the task
await as(admin)
await db.exec(`update tasks set details = details || '{"bill_no":"BILL-032"}' where transport_invoice_item_id = 'app-22'`)
await as(clerk)
const before3 = (await q(`select count(*)::int n from tasks where task_type = 'freight_bill_check'`))[0].n
const D3 = await id(`insert into order_dispatches(order_id, transporter_invoice_no, transporter_invoice_amount) values ('${O1}', 'ti 032', 900) returning id`)
ok('after the bill no. was edited, a dispatch with the invoice name raises no second freight task', (await q(`select count(*)::int n from tasks where task_type = 'freight_bill_check'`))[0].n === before3)
ok('and the task gets the dispatch linked', (await q(`select dispatch_id from tasks where transport_invoice_item_id = 'app-22'`))[0].dispatch_id === D3)
const O2 = await id(`insert into orders(order_no, buyer_id) values ('ORD-10', '${BA}') returning id`)
await as(admin)
await db.exec(`insert into order_dispatches(order_id, mill_invoice_no) values ('${O2}', 'MILL-1')`)
ok('the dispatch trigger still runs its mill-invoice half (no error, and no freight task for it)', (await q(`select count(*)::int n from tasks where task_type = 'freight_bill_check' and order_id = '${O2}'`))[0].n === 0)

// ---- changes follow the invoice while the task is open
await as(admin)
await db.exec(`update board_items set name = 'TI - 025A', values = values || '${J({ f_total: { text: '2,000' } })}' where item_id = 'app-20'`)
const s1 = (await q(`select title, amount, details from tasks where transport_invoice_item_id = 'app-20'`))[0]
ok('an open task follows its invoice: title, bill no. and amount', s1.title === 'TI - 025A - Transport Task' && s1.details.bill_no === 'TI - 025A' && Number(s1.amount) === 2000 && s1.details.transport_invoice === 'TI - 025A', JSON.stringify(s1))
ok('the change is logged', (await q(`select count(*)::int n from task_events where note like 'Transport Invoice changed%'`))[0].n >= 1)
await db.exec(`update tasks set details = details || '{"check_status":"cleared"}' where transport_invoice_item_id = 'app-20'`)
await db.exec(`update board_items set name = 'TI - 025B', values = values || '${J({ f_total: { text: '9,999' } })}' where item_id = 'app-20'`)
const s2 = (await q(`select title, amount from tasks where transport_invoice_item_id = 'app-20'`))[0]
ok('a cleared task is left alone', s2.title === 'TI - 025A - Transport Task' && Number(s2.amount) === 2000, JSON.stringify(s2))
await db.exec(`update tasks set status = 'done' where transport_invoice_item_id = 'app-5'`)
await db.exec(`update board_items set name = 'TI - 023X' where item_id = 'app-5'`)
ok('a done task is left alone', (await q(`select title from tasks where transport_invoice_item_id = 'app-5'`))[0].title === 'TI - 023 - Transport Task')
await db.exec(`update tasks set title = 'Manual title', amount = 111 where transport_invoice_item_id = 'app-7'`)
await db.exec(`update board_items set name = 'TI - 024Z', values = values || '${J({ f_total: { text: '5,000' } })}' where item_id = 'app-7'`)
const s3 = (await q(`select title, amount from tasks where transport_invoice_item_id = 'app-7'`))[0]
ok('a title or amount someone edited by hand is not overwritten', s3.title === 'Manual title' && Number(s3.amount) === 111, JSON.stringify(s3))

// ---- the link cell survives other edits of the invoice
await db.exec(`update board_items set values = values || '${J({ other: { text: 'x' } })}' where item_id = 'app-9'`)
ok('an unrelated invoice edit changes no task', (await q(`select count(*)::int n from task_events where note like 'Transport Invoice changed%' and task_id = (select id from tasks where transport_invoice_item_id='app-9')`))[0].n === 0)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
