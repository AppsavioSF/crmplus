-- Freight tasks: a dispatch's transporter invoice no. also matches the task's Transport Invoice (follows 20261202100000).
--
-- The dispatch path compared the transporter invoice no. only with the freight task's Transport Bill No. (details.bill_no). A task made
-- from Transport Invoice "TI - 901" starts with that bill no., but after someone edits the Transport Bill No. a dispatch carrying
-- "TI-901" made a second task. The guard now also compares the task's Transport Invoice name (details.transport_invoice), the way
-- freight_task_for_invoice already does. Only dispatch_tasks() changes; the mill-invoice half is unchanged. Safe to run twice.

begin;

create or replace function public.dispatch_tasks() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare o orders; days int; tr uuid; label text; tid uuid;
begin
  select * into o from orders where id = new.order_id;
  if not found then return null; end if;

  -- The mill invoice has to be carried to the buyer.
  if new.mill_invoice_no is not null and btrim(new.mill_invoice_no) <> ''
     and (tg_op = 'INSERT' or old.mill_invoice_no is distinct from new.mill_invoice_no) then
    select id into tid from tasks
     where dedupe_key = 'mill_inv_order:' || o.id and dispatch_id is null
       and coalesce(details->>'invoice_no', '') = '' and status not in ('done', 'cancelled')
     limit 1;
    if tid is not null then
      update tasks
         set dispatch_id = new.id,
             dedupe_key = 'mill_inv:' || new.id,
             title = 'Deliver mill invoice ' || btrim(new.mill_invoice_no) || ' (' || coalesce(o.order_no, 'order') || ')',
             details = details || (jsonb_build_object('invoice_no', btrim(new.mill_invoice_no),
                                                      'invoice_date', coalesce(new.mill_invoice_date::text, ''))
                                   - case when new.mill_invoice_date is null then 'invoice_date' else '' end)
       where id = tid;
    else
      select default_due_days into days from task_types where key = 'mill_invoice_delivery';
      insert into tasks (task_type, title, due_date, assigned_to, buyer_id, supplier_id, order_id, dispatch_id, details, dedupe_key)
      values ('mill_invoice_delivery', 'Deliver mill invoice ' || btrim(new.mill_invoice_no) || ' (' || coalesce(o.order_no, 'order') || ')',
              (now() at time zone 'Asia/Kolkata')::date + coalesce(days, 2), public.default_task_assignee(o.buyer_id),
              o.buyer_id, o.supplier_id, o.id, new.id,
              jsonb_build_object('delivery_status', 'not_delivered', 'invoice_no', btrim(new.mill_invoice_no),
                                 'invoice_date', coalesce(new.mill_invoice_date::text, '')) - case when new.mill_invoice_date is null then 'invoice_date' else '' end, 'mill_inv:' || new.id)
      on conflict (dedupe_key) do nothing;
    end if;
  end if;

  -- A transporter's bill has to be checked and paid.
  if new.transporter_invoice_no is not null and btrim(new.transporter_invoice_no) <> ''
     and (tg_op = 'INSERT' or old.transporter_invoice_no is distinct from new.transporter_invoice_no) then
    select t.transporter_id into tr from order_transports t where t.id = new.transport_id;
    -- the same bill already has a freight task: matched by its Transport Bill No. or by the Transport Invoice it belongs to (the
    -- bill no. may have been edited since), so use it and do not raise a second one
    tid := null;
    select id into tid from tasks
     where task_type = 'freight_bill_check' and status <> 'cancelled' and dedupe_key is distinct from 'freight:' || new.id
       and (public.freight_norm(details->>'bill_no') = public.freight_norm(new.transporter_invoice_no)
            or public.freight_norm(details->>'transport_invoice') = public.freight_norm(new.transporter_invoice_no))
     order by created_at limit 1;
    if tid is not null then
      perform set_config('app.system_task', '1', true);
      update tasks
         set dispatch_id = coalesce(dispatch_id, new.id),
             order_id = coalesce(order_id, o.id),
             transporter_id = coalesce(transporter_id, tr)
       where id = tid;
      perform set_config('app.system_task', '', true);
    else
      select default_due_days into days from task_types where key = 'freight_bill_check';
      -- (the freight task is raised by the system for whoever saved the dispatch, as the Transport Invoice path does)
      perform set_config('app.system_task', '1', true);
      insert into tasks (task_type, title, due_date, assigned_to, buyer_id, supplier_id, order_id, dispatch_id, transporter_id, amount, details, dedupe_key)
      values ('freight_bill_check', 'Check freight bill ' || btrim(new.transporter_invoice_no) || ' (' || coalesce(o.order_no, 'order') || ')',
              (now() at time zone 'Asia/Kolkata')::date + coalesce(days, 5), public.default_task_assignee(o.buyer_id),
              o.buyer_id, o.supplier_id, o.id, new.id, tr, coalesce(new.transporter_invoice_amount, 0),
              jsonb_build_object('check_status', 'outstanding', 'bill_no', btrim(new.transporter_invoice_no)), 'freight:' || new.id)
      on conflict (dedupe_key) do nothing;
      perform set_config('app.system_task', '', true);
    end if;
  end if;
  return null;
exception when others then
  perform set_config('app.system_task', '', true);
  raise;
end $$;

commit;
