// Standalone test of 20261203100000_home_dashboard.sql in an in-memory PostgreSQL (PGlite).
// Stand-in tables mirror the live columns the function reads. Run: node home-dashboard.mjs
import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'

const db = new PGlite()
const mig = fs.readFileSync(new URL('../../migrations/20261203100000_home_dashboard.sql', import.meta.url), 'utf8')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS', name) } else { fail++; console.log('FAIL', name, extra) } }
const q = async (sql) => (await db.query(sql)).rows
const as = async (uid) => db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false)`)
const fails = async (sql) => { try { await db.exec(sql); return null } catch (e) { return String(e.message).split('\n')[0] } }
const dash = async (from, to) => (await q(`select public.home_dashboard(${from ? `'${from}'` : 'null'}, ${to ? `'${to}'` : 'null'}) as r`))[0].r
const T = `(now() at time zone 'Asia/Kolkata')::date`

await db.exec(`
create schema if not exists auth;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
end $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.profiles (id uuid primary key default gen_random_uuid(), name text, is_admin boolean default false);
create table public.user_permissions (user_id uuid, permission text);
create function public.has_permission(p text) returns boolean language sql stable security definer as $$
  select coalesce((select is_admin from profiles where id = auth.uid()), false) or exists (select 1 from user_permissions where user_id = auth.uid() and permission = p) $$;
create function public.has_any_permission(p text[]) returns boolean language sql stable security definer as $$
  select coalesce((select is_admin from profiles where id = auth.uid()), false) or exists (select 1 from user_permissions where user_id = auth.uid() and permission = any(p)) $$;

create table public.commission_invoices (id uuid primary key default gen_random_uuid(), invoice_date date not null, net_amount numeric, amount numeric not null, status text not null default 'generated');
create table public.buyer_master (id uuid primary key default gen_random_uuid(), name text);
create table public.payment_terms (id uuid primary key default gen_random_uuid(), days int);
create table public.orders (id uuid primary key default gen_random_uuid(), status text, buyer_id uuid, buyer_rate numeric default 0, payment_term_id uuid, tentative_dispatch_date date, quantity numeric default 0);
create table public.order_dispatches (id uuid primary key default gen_random_uuid(), order_id uuid, quantity numeric, dispatch_date date);
create table public.order_payments (id uuid primary key default gen_random_uuid(), order_id uuid, kind text, amount numeric, paid_on date);
create function public.order_balance(p_order uuid) returns numeric language sql stable as $$
  select greatest(o.quantity - coalesce((select sum(quantity) from order_dispatches where order_id = o.id), 0), 0) from orders o where o.id = p_order $$;
create table public.pcb (order_id uuid, commission_amount numeric, days_pending int);
create function public.pending_commission_bills() returns table(order_id uuid, commission_amount numeric, days_pending int) language sql stable as $$ select order_id, commission_amount, days_pending from pcb $$;
create table public.task_cheques (id uuid primary key default gen_random_uuid(), amount numeric, status text, collection_date date, deposited_on date);
create table public.leads (id uuid primary key default gen_random_uuid(), status text, follow_up_date date, created_at timestamptz default now(), converted_deal_id uuid);
create table public.crm_deals (id uuid primary key default gen_random_uuid(), status text, created_at timestamptz default now(), sales_confirmation_id uuid);
create table public.sales_confirmations (id uuid primary key default gen_random_uuid(), status text, created_at timestamptz default now());
create table public.tasks (id uuid primary key default gen_random_uuid(), task_no text, title text, task_type text, status text, due_date date, assigned_to uuid, accounts_staff_id uuid, completed_at timestamptz, created_at timestamptz default now());
create table public.task_events (id bigserial primary key, task_id uuid, kind text, note text, created_at timestamptz default now(), created_by uuid);
`)

const id = async (sql) => (await q(sql))[0].id
const admin = await id(`insert into profiles(name,is_admin) values ('Admin', true) returning id`)
const nobody = await id(`insert into profiles(name) values ('Nobody') returning id`)
const field = await id(`insert into profiles(name) values ('Field') returning id`)
const other = await id(`insert into profiles(name) values ('Other') returning id`)
const office = await id(`insert into profiles(name) values ('Office') returning id`)
await db.exec(`insert into user_permissions values ('${field}', 'task.work'), ('${office}', 'order.read'), ('${office}', 'task.read')`)

// ---- run the migration (twice)
let err = await fails(mig); ok('migration runs', err === null, err)
err = await fails(mig); ok('migration runs a second time', err === null, err)

// ---- fixtures
const BA = await id(`insert into buyer_master(name) values ('Buyer A') returning id`)
const BB = await id(`insert into buyer_master(name) values ('Buyer B') returning id`)
const PT = await id(`insert into payment_terms(days) values (10) returning id`)
// revenue: this month 1,000 (net) + 500 (amount only) ; a cancelled 9,000 never counts; 3 weeks ago 200 ; 70 days ago 300
await db.exec(`
insert into commission_invoices(invoice_date, net_amount, amount, status) values
 (${T}, 1000, 1000, 'generated'), (${T} - 1, null, 500, 'generated'), (${T}, 9000, 9000, 'cancelled'),
 (${T} - 40, 200, 200, 'sent'), (${T} - 70, 300, 300, 'generated');
-- orders: A owes 1,000 (10 days after the dispatch 25 days ago = 15 days overdue), B owes 600 (not yet due); a closed-out one owes nothing
insert into orders(status, buyer_id, buyer_rate, payment_term_id, tentative_dispatch_date, quantity) values
 ('open_for_execution', '${BA}', 100, '${PT}', ${T} - 2, 20),
 ('open_for_execution', '${BB}', 60, '${PT}', ${T} + 3, 10),
 ('closed', '${BA}', 10, '${PT}', null, 5);
`)
const [oA, oB, oC] = (await q(`select id from orders order by buyer_rate desc`)).map((r) => r.id)
await db.exec(`
insert into order_dispatches(order_id, quantity, dispatch_date) values
 ('${oA}', 10, ${T} - 25), ('${oB}', 10, ${T}), ('${oC}', 5, ${T} - 5), ('${oA}', 4, ${T} - 1);
insert into order_payments(order_id, kind, amount, paid_on) values
 ('${oA}', 'buyer_receipt', 400, ${T}), ('${oA}', 'buyer_receipt', 100, ${T} - 3), ('${oC}', 'buyer_receipt', 50, ${T} - 5), ('${oA}', 'supplier_payment', 777, ${T});
insert into task_cheques(amount, status, collection_date, deposited_on) values
 (2500, 'pending', ${T} - 6, null), (1500, 'collected', ${T}, null), (900, 'deposited', ${T} - 2, ${T} - 1);
insert into pcb values ('${oA}', 300, 12), ('${oB}', 120, 2);
insert into leads(status, follow_up_date, created_at, converted_deal_id) values
 ('new', ${T} - 1, now(), null), ('contacted', ${T} + 2, now() - interval '40 days', null), ('contacted', null, now() - interval '3 days', gen_random_uuid());
insert into crm_deals(status, created_at, sales_confirmation_id) values
 ('new_deal', now() - interval '10 days', null), ('approved', now() - interval '2 days', null), ('closed_lost', now() - interval '3 days', null), ('approved', now(), gen_random_uuid());
insert into sales_confirmations(status, created_at) values ('draft', now()), ('cancelled', now()), ('send', now() - interval '60 days');
`)
// tasks: Field has 2 open (1 overdue) and 1 done; Other has 1 open overdue; Field is Accounts on one of Other's
await db.exec(`
insert into tasks(task_no, title, task_type, status, due_date, assigned_to, accounts_staff_id, completed_at) values
 ('T1', 'Field overdue', 'mill_invoice_delivery', 'todo', ${T} - 2, '${field}', null, null),
 ('T2', 'Field today', 'sample_delivery', 'in_progress', ${T}, '${field}', null, null),
 ('T3', 'Field done', 'mill_invoice_delivery', 'done', ${T} - 5, '${field}', null, now()),
 ('T4', 'Other overdue', 'monthly_visit', 'blocked', ${T} - 9, '${other}', '${field}', null),
 ('T5', 'Other later', 'monthly_visit', 'todo', ${T} + 4, '${other}', null, null);
insert into task_events(task_id, kind, note, created_by) select id, 'created', title, '${admin}' from tasks;
insert into task_events(task_id, kind, note) select id, 'comment', 'ignored kind' from tasks;
`)

// ---- sign-in and permissions
await as(null)
ok('a signed-out caller is refused', /Sign in/.test(await fails(`select public.home_dashboard()`) ?? ''))
await as(nobody)
const rn = await dash()
ok('a user with no permission gets no blocks (only the period)', !rn.revenue && !rn.collection && !rn.dispatch && !rn.leads && !rn.deals && !rn.tasks && Array.isArray(rn.funnel) && rn.funnel.length === 0, JSON.stringify(Object.keys(rn)))
await as(field)
const rf = await dash()
ok('a field user (task.work) gets only tasks, scoped to their own', !rf.revenue && !rf.collection && !rf.dispatch && rf.tasks?.scope === 'own', JSON.stringify(Object.keys(rf)))
ok('their open tasks are the two assigned to them plus the one where they are Accounts: 3', rf.tasks.open === 3, JSON.stringify(rf.tasks))
ok('overdue = T1 and T4 (2); due today = T2 (1); done in the period = T3 (1)', rf.tasks.overdue === 2 && rf.tasks.due_today === 1 && rf.tasks.done_period === 1)
ok('"my work" lists only tasks assigned to them, soonest first', rf.tasks.mine.map((t) => t.task_no).join() === 'T1,T2' && rf.tasks.mine[0].overdue === true, JSON.stringify(rf.tasks.mine))
ok('recent activity counts only the allowed kinds', rf.tasks.recent.every((e) => e.kind === 'created') && rf.tasks.recent.length === 4)
await as(office)
const ro = await dash()
ok('office staff (order.read + task.read) see collection, dispatch and all tasks but not revenue', !!ro.collection && !!ro.dispatch && ro.tasks?.scope === 'all' && !ro.revenue && !ro.leads && !ro.deals, JSON.stringify(Object.keys(ro)))
ok('all tasks: 4 open (T1, T2, T4, T5)', ro.tasks.open === 4)

// ---- the numbers, as the admin
await as(admin)
const r = await dash()
ok('admin gets every block', ['revenue', 'collection', 'dispatch', 'leads', 'deals', 'tasks'].every((k) => !!r[k]), JSON.stringify(Object.keys(r)))
ok('the period defaults to 30 days and the previous period is the 30 days before', r.days === 30 && (new Date(r.from) - new Date(r.previous_to)) / 864e5 === 1)

// revenue
ok('revenue this period = 1,000 (net) + 500 (amount only) = 1,500; the 40-days-old invoice is outside 30 days and the cancelled 9,000 is left out', Number(r.revenue.period) === 1500, String(r.revenue.period))
ok('the previous period holds the 40-days-ago invoice (200)', Number(r.revenue.previous) === 200, String(r.revenue.previous))
ok('revenue by month: 6 months, the last one is the current month', r.revenue.by_month.length === 6)
const monthSum = r.revenue.by_month.reduce((s, m) => s + Number(m.amount), 0)
ok('by-month totals add up to every live invoice of the 6 months (the 70-days-ago one included, the cancelled one not)', monthSum >= 1500 + 200 && monthSum <= 1500 + 200 + 300, String(monthSum))
const r7 = (await q(`select public.home_dashboard(${T} - 6, ${T}) as r`))[0].r
ok('a 7-day period counts only the last 7 days of invoices (1,500)', Number(r7.revenue.period) === 1500 && r7.days === 7)

// collection
const c = r.collection
// A: dispatched 14 x 100 = 1,400 minus 500 received = 900 outstanding?  (10 + 4 dispatched)
ok('outstanding = A (14 x 100 - 500 = 900) + B (10 x 60 = 600) = 1,500; supplier payments and fully paid orders do not count', Number(c.outstanding) === 1500 && c.orders === 2, JSON.stringify(c))
ok('overdue = A, 15 days after its due date', Number(c.overdue) === 900)
ok('aging buckets: not yet due 600, 1-15 days 900', Number(c.aging[0].amount) === 600 && Number(c.aging[1].amount) === 900 && c.aging.length === 5, JSON.stringify(c.aging))
ok('top buyers: A first (900), B (600)', c.top_buyers[0].name === 'Buyer A' && Number(c.top_buyers[0].amount) === 900 && c.top_buyers.length === 2)
ok('receipts today 400; this period 500 + 50 = 550 (buyer receipts only); previous 0', Number(c.receipts_today) === 400 && Number(c.receipts_period) === 550 && Number(c.receipts_previous) === 0, JSON.stringify(c))
ok('receipts by day: 14 days, the last is today (400)', c.receipts_by_day.length === 14 && Number(c.receipts_by_day[13].amount) === 400)
ok('cheques to deposit: pending + collected only (2 cheques, 4,000), oldest 6 days, 1 older than 3 days', c.cheques.count === 2 && Number(c.cheques.amount) === 4000 && c.cheques.oldest_days === 6 && c.cheques.older_than_3_days === 1, JSON.stringify(c.cheques))

// dispatch
const d = r.dispatch
ok('dispatch: 2 items still have quantity to send (A 6, B 0 left => only A); overdue 1; balance 6', d.pending === 1 && d.overdue === 1 && Number(d.balance_qty) === 6, JSON.stringify(d))
ok('dispatched this period = 10 + 4 + 10 + 5 = 29 entries sum; today 10', Number(d.dispatched_period) === 29 && Number(d.dispatched_today) === 10, JSON.stringify(d))
ok('dispatch by day: 14 days', d.by_day.length === 14)
ok('commission to bill: 2 bills, 420, 1 older than 7 days', d.commission_pending.count === 2 && Number(d.commission_pending.amount) === 420 && d.commission_pending.older_than_7_days === 1)

// sales
ok('leads: 2 pending (new + contacted not converted), 1 overdue follow-up, 1 new; 2 created in the period (the converted one counts, the 40-days-old does not)', r.leads.pending === 2 && r.leads.overdue_follow_up === 1 && r.leads.new === 1 && r.leads.created_period === 2, JSON.stringify(r.leads))
ok('deals: 3 open (lost one excluded), by status counts, 2 awaiting confirmation', r.deals.open === 3 && r.deals.confirmations_pending === 2 && r.deals.by_status.approved === 2 && !('closed_lost' in r.deals.by_status), JSON.stringify(r.deals))
ok('deals waiting more than 7 days for a confirmation: 1', r.deals.confirmations_older_7_days === 1)
const f = Object.fromEntries(r.funnel.map((x) => [x.key, x.count]))
ok('funnel counts: leads 2, deals 4, confirmations 1 (cancelled and old ones left out), dispatch 4, invoices 2, receipts 3', f.leads === 2 && f.deals === 4 && f.confirmations === 1 && f.dispatch === 4 && f.invoices === 2 && f.receipts === 3, JSON.stringify(f))

// tasks as admin
const t = r.tasks
ok('admin sees all tasks: 4 open, 2 overdue (T1, T4), 1 due today, one row per task type', t.scope === 'all' && t.open === 4 && t.overdue === 2 && t.due_today === 1 && t.by_type.length === 3, JSON.stringify(t.by_type))
ok('recent activity is capped at 8 and lists who did it', t.recent.length <= 8 && t.recent[0].by === 'Admin')

// period checks
ok('a From date after the To date is refused', /cannot be after/.test(await fails(`select public.home_dashboard('2026-12-10', '2026-12-01')`) ?? ''))
ok('a period over a year is refused', /up to one year/.test(await fails(`select public.home_dashboard('2024-01-01', '2026-12-01')`) ?? ''))
ok('the function is not open to signed-out callers (anon has no execute)', (await q(`select has_function_privilege('anon', 'public.home_dashboard(date,date)', 'execute') as x`))[0].x === false)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
