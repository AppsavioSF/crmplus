-- The landing dashboard: one function that returns every block the home page shows, each only if the signed-in user may see its data.
--
-- home_dashboard(p_from, p_to): the period defaults to the last 30 days (India time); the previous period of the same length is
-- returned for the "vs previous" figures. Permissions follow the existing dashboards:
--   revenue             order.manage or report.view          (commission invoices, cancelled ones excluded)
--   collection, cheques order.read/manage or task.read/manage (same sums as collection_dashboard())
--   dispatch, billing   order.read or order.manage
--   leads               lead.manage or lead.qualify
--   deals, SCs          deal.read / sc.read or sc.manage
--   tasks               task.read or task.manage see all; task.work alone sees the tasks assigned to them or where they are Accounts
-- Read-only (stable); writes nothing. Safe to run twice.

begin;

create or replace function public.home_dashboard(p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  t date := (now() at time zone 'Asia/Kolkata')::date;
  d1 date; d2 date; n int; pf date; pt date;
  uid uuid := auth.uid();
  can_order boolean; can_money boolean; can_lead boolean; can_deal boolean; can_sc boolean; can_task_all boolean; can_task_own boolean;
  res jsonb;
  blk jsonb;
  fun jsonb := '[]'::jsonb;
  a numeric; b numeric; c numeric; d numeric;
begin
  if uid is null then raise exception 'Sign in to see the dashboard'; end if;
  d2 := coalesce(p_to, t);
  d1 := coalesce(p_from, d2 - 29);
  if d1 > d2 then raise exception 'The From date cannot be after the To date'; end if;
  if d2 - d1 > 365 then raise exception 'Choose a period of up to one year'; end if;
  n := d2 - d1 + 1;
  pt := d1 - 1;
  pf := pt - (n - 1);

  can_order := has_permission('order.read') or has_permission('order.manage');
  can_money := has_permission('order.manage') or has_permission('report.view');
  can_lead := has_permission('lead.manage') or has_permission('lead.qualify');
  can_deal := has_permission('deal.read');
  can_sc := has_permission('sc.read') or has_permission('sc.manage') or has_permission('deal.read');
  can_task_all := has_permission('task.read') or has_permission('task.manage');
  can_task_own := has_permission('task.work');

  res := jsonb_build_object('as_of', t, 'from', d1, 'to', d2, 'previous_from', pf, 'previous_to', pt, 'days', n);

  -- ---------------------------------------------------------------- revenue: commission invoiced
  if can_money then
    select jsonb_build_object(
             'period', coalesce(sum(v) filter (where invoice_date between d1 and d2), 0),
             'previous', coalesce(sum(v) filter (where invoice_date between pf and pt), 0),
             'invoices', count(*) filter (where invoice_date between d1 and d2))
      into blk
      from (select invoice_date, coalesce(net_amount, amount) v from commission_invoices where status <> 'cancelled') ci;
    blk := blk || jsonb_build_object('by_month', (
      select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'label', to_char(m, 'Mon'),
                                          'amount', coalesce(x.amt, 0), 'invoices', coalesce(x.cnt, 0)) order by m)
        from generate_series(date_trunc('month', t::timestamp) - interval '5 months', date_trunc('month', t::timestamp), interval '1 month') m
        left join (select date_trunc('month', invoice_date::timestamp) mm, sum(coalesce(net_amount, amount)) amt, count(*) cnt
                     from commission_invoices where status <> 'cancelled' group by 1) x on x.mm = m));
    res := res || jsonb_build_object('revenue', blk);
    select count(*) into a from commission_invoices where status <> 'cancelled' and invoice_date between d1 and d2;
    fun := fun || jsonb_build_array(jsonb_build_object('key', 'invoices', 'label', 'Commission invoices', 'count', a));
  end if;

  -- ---------------------------------------------------------------- collection: outstanding, aging, receipts, cheques
  if can_order or can_task_all then
    with ord as (
      select o.id, o.buyer_id,
             (coalesce((select sum(x.quantity) from order_dispatches x where x.order_id = o.id), 0) * o.buyer_rate)
               - coalesce((select sum(p.amount) from order_payments p where p.order_id = o.id and p.kind = 'buyer_receipt'), 0) as outstanding,
             (select min(x.dispatch_date) from order_dispatches x where x.order_id = o.id) + coalesce(pt2.days, 0) as due
        from orders o left join payment_terms pt2 on pt2.id = o.payment_term_id
       where o.status in ('confirmed', 'open_for_execution', 'closed')
    ), open_ord as (select * from ord where outstanding > 0 and due is not null)
    select jsonb_build_object(
             'outstanding', coalesce(sum(outstanding), 0),
             'overdue', coalesce(sum(outstanding) filter (where due < t), 0),
             'orders', count(*),
             'aging', jsonb_build_array(
               jsonb_build_object('label', 'Not yet due', 'orders', count(*) filter (where due >= t), 'amount', coalesce(sum(outstanding) filter (where due >= t), 0)),
               jsonb_build_object('label', '1-15 days', 'orders', count(*) filter (where t - due between 1 and 15), 'amount', coalesce(sum(outstanding) filter (where t - due between 1 and 15), 0)),
               jsonb_build_object('label', '16-30 days', 'orders', count(*) filter (where t - due between 16 and 30), 'amount', coalesce(sum(outstanding) filter (where t - due between 16 and 30), 0)),
               jsonb_build_object('label', '31-60 days', 'orders', count(*) filter (where t - due between 31 and 60), 'amount', coalesce(sum(outstanding) filter (where t - due between 31 and 60), 0)),
               jsonb_build_object('label', 'Over 60 days', 'orders', count(*) filter (where t - due > 60), 'amount', coalesce(sum(outstanding) filter (where t - due > 60), 0))),
             'top_buyers', coalesce((
               select jsonb_agg(jsonb_build_object('buyer_id', q.buyer_id, 'name', bm.name, 'amount', q.amt, 'orders', q.cnt) order by q.amt desc)
                 from (select buyer_id, sum(outstanding) amt, count(*) cnt from open_ord group by buyer_id order by sum(outstanding) desc limit 5) q
                 left join buyer_master bm on bm.id = q.buyer_id), '[]'::jsonb))
      into blk from open_ord;
    select blk || jsonb_build_object(
             'receipts_today', coalesce(sum(amount) filter (where paid_on = t), 0),
             'receipts_period', coalesce(sum(amount) filter (where paid_on between d1 and d2), 0),
             'receipts_previous', coalesce(sum(amount) filter (where paid_on between pf and pt), 0),
             'receipts_count', count(*) filter (where paid_on between d1 and d2),
             'receipts_by_day', (
               select jsonb_agg(jsonb_build_object('date', g::date, 'amount', coalesce(x.amt, 0)) order by g)
                 from generate_series(t - 13, t, interval '1 day') g
                 left join (select paid_on, sum(amount) amt from order_payments where kind = 'buyer_receipt' and paid_on >= t - 13 group by 1) x on x.paid_on = g::date))
      into blk from order_payments where kind = 'buyer_receipt';
    select blk || jsonb_build_object('cheques', jsonb_build_object(
             'count', count(*), 'amount', coalesce(sum(amount), 0), 'oldest_days', coalesce(max(t - collection_date), 0),
             'older_than_3_days', count(*) filter (where collection_date < t - 3)))
      into blk from task_cheques where deposited_on is null and status in ('pending', 'collected');
    res := res || jsonb_build_object('collection', blk);
    select count(*) into a from order_payments where kind = 'buyer_receipt' and paid_on between d1 and d2;
    fun := fun || jsonb_build_array(jsonb_build_object('key', 'receipts', 'label', 'Receipts recorded', 'count', a));
  end if;

  -- ---------------------------------------------------------------- dispatch and billing
  if can_order then
    select jsonb_build_object('pending', count(*), 'overdue', count(*) filter (where tentative_dispatch_date < t), 'balance_qty', coalesce(sum(bal), 0))
      into blk from (select o.tentative_dispatch_date, order_balance(o.id) bal
                       from orders o where o.status in ('confirmed', 'open_for_execution')) q where bal > 0;
    select blk || jsonb_build_object(
             'dispatched_period', coalesce(sum(quantity) filter (where dispatch_date between d1 and d2), 0),
             'dispatched_previous', coalesce(sum(quantity) filter (where dispatch_date between pf and pt), 0),
             'entries_period', count(*) filter (where dispatch_date between d1 and d2),
             'dispatched_today', coalesce(sum(quantity) filter (where dispatch_date = t), 0),
             'by_day', (
               select jsonb_agg(jsonb_build_object('date', g::date, 'qty', coalesce(x.qty, 0), 'entries', coalesce(x.cnt, 0)) order by g)
                 from generate_series(t - 13, t, interval '1 day') g
                 left join (select dispatch_date, sum(quantity) qty, count(*) cnt from order_dispatches where dispatch_date >= t - 13 group by 1) x on x.dispatch_date = g::date))
      into blk from order_dispatches;
    select blk || jsonb_build_object('commission_pending', jsonb_build_object(
             'count', count(*), 'amount', coalesce(sum(commission_amount), 0), 'older_than_7_days', count(*) filter (where days_pending > 7)))
      into blk from pending_commission_bills();
    res := res || jsonb_build_object('dispatch', blk);
    select count(*) into a from order_dispatches where dispatch_date between d1 and d2;
    fun := fun || jsonb_build_array(jsonb_build_object('key', 'dispatch', 'label', 'Dispatch entries', 'count', a));
  end if;

  -- ---------------------------------------------------------------- sales: leads, deals, confirmations
  if can_lead then
    select jsonb_build_object('pending', count(*) filter (where status in ('new', 'contacted') and converted_deal_id is null),
                              'overdue_follow_up', count(*) filter (where status in ('new', 'contacted') and converted_deal_id is null and follow_up_date < t),
                              'new', count(*) filter (where status = 'new'),
                              'created_period', count(*) filter (where created_at::date between d1 and d2),
                              'created_previous', count(*) filter (where created_at::date between pf and pt))
      into blk from leads;
    res := res || jsonb_build_object('leads', blk);
    a := (blk->>'created_period')::numeric;
    fun := jsonb_build_array(jsonb_build_object('key', 'leads', 'label', 'Leads', 'count', a)) || fun;
  end if;
  if can_deal then
    select jsonb_build_object(
             'by_status', coalesce(jsonb_object_agg(s.status, s.cnt) filter (where s.status <> 'closed_lost'), '{}'::jsonb),
             'open', coalesce(sum(s.cnt) filter (where s.status <> 'closed_lost'), 0))
      into blk from (select status, count(*) cnt from crm_deals group by 1) s;
    select blk || jsonb_build_object(
             'created_period', count(*) filter (where created_at::date between d1 and d2),
             'created_previous', count(*) filter (where created_at::date between pf and pt),
             'confirmations_pending', count(*) filter (where sales_confirmation_id is null and status <> 'closed_lost'),
             'confirmations_older_7_days', count(*) filter (where sales_confirmation_id is null and status <> 'closed_lost' and created_at::date < t - 7))
      into blk from crm_deals;
    res := res || jsonb_build_object('deals', blk);
    a := (blk->>'created_period')::numeric;
    fun := fun || jsonb_build_array(jsonb_build_object('key', 'deals', 'label', 'Deals', 'count', a));
  end if;
  if can_sc then
    select count(*) into a from sales_confirmations where status <> 'cancelled' and created_at::date between d1 and d2;
    fun := fun || jsonb_build_array(jsonb_build_object('key', 'confirmations', 'label', 'Sales confirmations', 'count', a));
  end if;

  -- ---------------------------------------------------------------- tasks
  if can_task_all or can_task_own then
    with vis as (
      select * from tasks where can_task_all or assigned_to = uid or accounts_staff_id = uid
    ), o as (select * from vis where status in ('todo', 'in_progress', 'blocked'))
    select jsonb_build_object(
             'scope', case when can_task_all then 'all' else 'own' end,
             'open', (select count(*) from o),
             'overdue', (select count(*) from o where due_date < t),
             'due_today', (select count(*) from o where due_date = t),
             'done_period', (select count(*) from vis where status = 'done' and completed_at::date between d1 and d2),
             'by_type', coalesce((select jsonb_agg(jsonb_build_object('type', task_type, 'todo', todo, 'in_progress', inp, 'blocked', blk2, 'done', dn, 'overdue', od) order by task_type)
                                    from (select task_type,
                                                 count(*) filter (where status = 'todo') todo, count(*) filter (where status = 'in_progress') inp,
                                                 count(*) filter (where status = 'blocked') blk2, count(*) filter (where status = 'done') dn,
                                                 count(*) filter (where status in ('todo', 'in_progress', 'blocked') and due_date < t) od
                                            from vis group by task_type) z), '[]'::jsonb),
             'mine', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'task_no', task_no, 'title', title, 'task_type', task_type, 'status', status,
                                                                   'due_date', due_date, 'overdue', due_date < t) order by due_date, created_at)
                                 from (select * from o where assigned_to = uid order by due_date, created_at limit 6) m), '[]'::jsonb),
             'recent', coalesce((select jsonb_agg(jsonb_build_object('task_id', e.task_id, 'task_no', v.task_no, 'title', v.title, 'kind', e.kind,
                                                                     'note', e.note, 'at', e.created_at, 'by', pr.name) order by e.created_at desc)
                                   from (select * from task_events where kind in ('created', 'status', 'payment', 'proof', 'assigned')
                                          and task_id in (select id from vis) order by created_at desc limit 8) e
                                   join vis v on v.id = e.task_id
                                   left join profiles pr on pr.id = e.created_by), '[]'::jsonb))
      into blk;
    res := res || jsonb_build_object('tasks', blk);
  end if;

  res := res || jsonb_build_object('funnel', fun);
  return res;
end $$;

revoke all on function public.home_dashboard(date, date) from public, anon;
grant execute on function public.home_dashboard(date, date) to authenticated;

-- The Sales follow-up dashboard's revenue tile counted cancelled commission invoices. The landing dashboard leaves them out, so the
-- tile does too (one added condition), and the two pages show the same figure.
do $$
declare def text;
begin
  if to_regprocedure('public.sales_followup_dashboard()') is null then return; end if;
  select pg_get_functiondef('public.sales_followup_dashboard()'::regprocedure) into def;
  if position('status <> ''cancelled''' in def) = 0 and position('into c, a, d from commission_invoices;' in def) > 0 then
    def := replace(def, 'into c, a, d from commission_invoices;', 'into c, a, d from commission_invoices where status <> ''cancelled'';');
    execute def;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
