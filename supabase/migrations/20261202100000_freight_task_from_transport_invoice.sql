-- Transport Invoice <-> Transport Freight Invoice (Tasks): one freight task per Transport Invoice, in `tasks`.
--
-- Until now the Transport Invoice screen made its "<invoice> - Transport Task" row in a monday-shaped copy (board_items, board
-- 5027269319) that no Tasks screen reads, while the Tasks board "Transport Freight Invoice" reads `tasks` (type freight_bill_check,
-- made from a dispatch's transporter invoice number). Two lists, no link. After this:
--   * `tasks` is the one freight record. tasks.transport_invoice_item_id names the Transport Invoice (board_items id, unique).
--   * freight_task_for_invoice(...) makes (or finds) the task of an invoice, sets the invoice's "link to Kaarthika Transport
--     Freight Invoice" cell to it (ids "task-<uuid>"), and is safe to call twice.
--   * a freight task already raised from a dispatch with the same bill number is linked instead of duplicated, and the dispatch
--     path no longer raises a second task for a bill that a Transport Invoice already has.
--   * an invoice's later name / Total Amount changes follow its freight task while the task is still open (not cleared / done).
--   * buyer = exact normalized name match of the invoice's Buyer/to; no match -> no buyer, no Person, details.needs_assignment.
--   * backfill: the 6 freight rows made in the app (item ids app-N) with a valid invoice get a task; the rows imported from monday
--     stay as archive. A report (last result of this script) lists what was created, linked, flagged and not migrated.
-- Safe to run twice. Run it in the Supabase SQL editor; it does not delete anything.

begin;

-- ---------------------------------------------------------------- 1. the link
alter table public.tasks add column if not exists transport_invoice_item_id text;
create unique index if not exists tasks_transport_invoice_item_uq on public.tasks (transport_invoice_item_id) where transport_invoice_item_id is not null;

-- ---------------------------------------------------------------- 2. helpers
create or replace function public.freight_norm(t text) returns text
language sql immutable as $$ select lower(regexp_replace(coalesce(t, ''), '[^A-Za-z0-9]', '', 'g')) $$;

create or replace function public.freight_num(t text) returns numeric
language plpgsql immutable as $$
begin
  return nullif(regexp_replace(coalesce(t, ''), '[^0-9.\-]', '', 'g'), '')::numeric;
exception when others then
  return null;
end $$;

-- the id of a board's column by normalized title (and type)
create or replace function public.freight_col(p_board text, p_title text, p_type text default null) returns text
language sql stable security definer set search_path = public as $$
  select c->>'id' from board_snapshots s, jsonb_array_elements(s.columns) c
   where s.board_id = p_board and public.freight_norm(c->>'title') = p_title and (p_type is null or c->>'type' = p_type)
   limit 1
$$;

revoke all on function public.freight_col(text, text, text) from public, anon;
grant execute on function public.freight_col(text, text, text) to authenticated;

-- ---------------------------------------------------------------- 3. let the helpers below write a task on a user's behalf
-- task_guard lets only people who manage tasks create or change a task's assignment and amounts. The functions of this script run
-- for people who raise Transport Invoices (order.manage), so they may switch the guard's "system" mode on for one statement.
do $$
declare def text;
begin
  select pg_get_functiondef('public.task_guard()'::regprocedure) into def;
  if position('app.system_task' in def) = 0 then
    def := replace(def, 'system boolean := auth.uid() is null;',
                   E'system boolean := auth.uid() is null or coalesce(current_setting(''app.system_task'', true), '''') = ''1'';');
    if position('app.system_task' in def) = 0 then
      raise exception 'task_guard did not have the expected line; nothing changed';
    end if;
    execute def;
  end if;
end $$;

-- ---------------------------------------------------------------- 4. the invoice's link cell
create or replace function public.freight_link_invoice_cell(p_item text, p_task uuid, p_title text) returns void
language plpgsql security definer set search_path = public as $$
declare col text;
begin
  col := public.freight_col('5027015093', 'linktokaarthikatransportfreightinvoice', 'board_relation');
  if col is null then return; end if;
  update board_items bi
     set values = bi.values || jsonb_build_object(col, jsonb_build_object('text', p_title, 'ids', jsonb_build_array('task-' || p_task::text))),
         updated_at = now()
   where bi.board_id = '5027015093' and bi.item_id = p_item;
end $$;

revoke all on function public.freight_link_invoice_cell(text, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 5. make the task
create or replace function public.freight_make_task(p_item text, p_name text, p_amount numeric, p_buyer_name text) returns public.tasks
language plpgsql security definer set search_path = public as $$
declare buyers uuid[]; b uuid; days int; who uuid; needs boolean; t tasks;
begin
  if public.freight_norm(p_buyer_name) <> '' then
    select array_agg(id) into buyers from buyer_master where public.freight_norm(name) = public.freight_norm(p_buyer_name);
    if array_length(buyers, 1) = 1 then b := buyers[1]; end if;
  end if;
  select default_due_days into days from task_types where key = 'freight_bill_check';
  who := case when b is null then null else public.default_task_assignee(b) end;
  needs := who is null;
  perform set_config('app.system_task', '1', true);
  insert into tasks (task_type, title, due_date, buyer_id, amount, details, dedupe_key, transport_invoice_item_id, created_by)
  values ('freight_bill_check', btrim(p_name) || ' - Transport Task', (now() at time zone 'Asia/Kolkata')::date + coalesce(days, 5), b,
          greatest(coalesce(p_amount, 0), 0),
          jsonb_build_object('check_status', 'outstanding', 'bill_no', btrim(p_name), 'transport_invoice', btrim(p_name))
            || case when coalesce(p_amount, 0) > 0 then jsonb_build_object('invoice_amount', p_amount) else '{}'::jsonb end
            || case when needs then jsonb_build_object('needs_assignment', true,
                    'needs_assignment_reason', case when b is null then 'No buyer matched the invoice''s Buyer/to' else 'The buyer has no active Messenger' end)
               else '{}'::jsonb end,
          'tinv:' || p_item, p_item, auth.uid())
  on conflict (dedupe_key) do nothing
  returning * into t;
  perform set_config('app.system_task', '', true);
  if t.id is null then select * into t from tasks where dedupe_key = 'tinv:' || p_item; end if;
  if needs and t.id is not null then
    perform public.task_log(t.id, 'system', null, 'needs_assignment', 'Assign a buyer and a Person: ' ||
      case when b is null then 'no buyer matched the invoice''s Buyer/to' else 'the buyer has no active Messenger' end, null, 'flag:' || t.id);
  end if;
  return t;
exception when others then
  perform set_config('app.system_task', '', true);
  raise;
end $$;

revoke all on function public.freight_make_task(text, text, numeric, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 6. the function the Transport Invoice screen calls
create or replace function public.freight_task_for_invoice(p_item text, p_name text default null, p_amount numeric default null, p_buyer_name text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv board_items; nm text; t tasks; how text;
begin
  if not (has_permission('order.manage') or has_permission('task.manage')) then
    raise exception 'You need permission to manage orders or tasks';
  end if;
  select * into inv from board_items bi where bi.board_id = '5027015093' and bi.item_id = p_item;
  if not found then raise exception 'Transport Invoice % was not found', p_item; end if;
  nm := coalesce(nullif(btrim(p_name), ''), inv.name);
  perform pg_advisory_xact_lock(hashtext('tinv:' || p_item));

  select * into t from tasks where transport_invoice_item_id = p_item;
  if found then
    how := 'existing';
  else
    -- a freight task already raised from the dispatch with the same bill number is the invoice's task
    select * into t from tasks
     where task_type = 'freight_bill_check' and transport_invoice_item_id is null and status <> 'cancelled'
       and (public.freight_norm(details->>'bill_no') = public.freight_norm(nm) or public.freight_norm(details->>'transport_invoice') = public.freight_norm(nm))
     order by created_at limit 1 for update;
    if found then
      perform set_config('app.system_task', '1', true);
      update tasks
         set transport_invoice_item_id = p_item,
             details = details || jsonb_build_object('transport_invoice', nm)
                        || case when status in ('todo', 'in_progress', 'blocked') and amount = 0 and coalesce(p_amount, 0) > 0 then jsonb_build_object('invoice_amount', p_amount) else '{}'::jsonb end,
             amount = case when status in ('todo', 'in_progress', 'blocked') and amount = 0 and coalesce(p_amount, 0) > 0 then p_amount else amount end
       where id = t.id returning * into t;
      perform set_config('app.system_task', '', true);
      perform public.task_log(t.id, 'system', null, nm, 'Linked to Transport Invoice ' || nm);
      how := 'dispatch_task';
    else
      t := public.freight_make_task(p_item, nm, p_amount, p_buyer_name);
      how := 'created';
    end if;
  end if;

  perform public.freight_link_invoice_cell(p_item, t.id, t.title);
  return jsonb_build_object('task_id', t.id, 'task_no', t.task_no, 'title', t.title, 'how', how,
                            'needs_assignment', coalesce((t.details->>'needs_assignment')::boolean, false));
exception when others then
  perform set_config('app.system_task', '', true);
  raise;
end $$;

revoke all on function public.freight_task_for_invoice(text, text, numeric, text) from public, anon;
grant execute on function public.freight_task_for_invoice(text, text, numeric, text) to authenticated;

-- ---------------------------------------------------------------- 7. the invoice's later changes follow its open task
create or replace function public.freight_sync_from_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
declare amt text; old_total numeric; new_total numeric; t tasks;
begin
  amt := public.freight_col('5027015093', 'totalamount');
  old_total := case when amt is null then null else public.freight_num(old.values->amt->>'text') end;
  new_total := case when amt is null then null else public.freight_num(new.values->amt->>'text') end;
  if old.name is not distinct from new.name and old_total is not distinct from new_total then return null; end if;
  for t in select * from tasks
            where transport_invoice_item_id = new.item_id and status in ('todo', 'in_progress', 'blocked')
              and coalesce(details->>'check_status', '') <> 'cleared' loop
    perform set_config('app.system_task', '1', true);
    update tasks x
       set title = case when x.title = old.name || ' - Transport Task' then new.name || ' - Transport Task' else x.title end,
           details = x.details
                     || jsonb_build_object('transport_invoice', new.name)
                     || case when public.freight_norm(x.details->>'bill_no') = public.freight_norm(old.name) then jsonb_build_object('bill_no', new.name) else '{}'::jsonb end
                     || case when new_total is not null and new_total is distinct from old_total and (x.amount = 0 or x.amount = coalesce(public.freight_num(x.details->>'invoice_amount'), -1))
                             then jsonb_build_object('invoice_amount', new_total) else '{}'::jsonb end,
           -- the amount follows the invoice only while nobody has edited it by hand (it still equals what was last taken from the invoice)
           amount = case when new_total is not null and new_total is distinct from old_total and (x.amount = 0 or x.amount = coalesce(public.freight_num(x.details->>'invoice_amount'), -1)) then new_total else x.amount end
     where x.id = t.id;
    perform set_config('app.system_task', '', true);
    perform public.task_log(t.id, 'system', old.name, new.name, 'Transport Invoice changed: the open freight task follows it', null, null);
  end loop;
  return null;
exception when others then
  perform set_config('app.system_task', '', true);
  raise;
end $$;

drop trigger if exists trg_freight_sync_from_invoice on public.board_items;
create trigger trg_freight_sync_from_invoice after update on public.board_items
  for each row when (new.board_id = '5027015093' and (old.name is distinct from new.name or old.values is distinct from new.values))
  execute function public.freight_sync_from_invoice();

-- ---------------------------------------------------------------- 8. the dispatch path no longer duplicates an invoice's task
-- (the mill-invoice half is unchanged; the freight half first looks for a freight task with the same bill number)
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
    -- the same bill already has a freight task (for instance from its Transport Invoice): use it, do not raise a second one
    tid := null;
    select id into tid from tasks
     where task_type = 'freight_bill_check' and status <> 'cancelled' and dedupe_key is distinct from 'freight:' || new.id
       and public.freight_norm(details->>'bill_no') = public.freight_norm(new.transporter_invoice_no)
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

-- ---------------------------------------------------------------- 9. backfill + report
create temp table if not exists _freight_report (kind text, ref text, detail text);
truncate _freight_report;

do $$
declare
  inv_board constant text := '5027015093';
  frt_board constant text := '5027269319';
  rel text; buyer_col text; amt_col text;
  inv board_items; f board_items; t tasks;
  inv_id text; made int := 0; linked int := 0; arch_ok int := 0;
begin
  rel := public.freight_col(frt_board, 'transportinvoice', 'board_relation');
  buyer_col := public.freight_col(inv_board, 'buyerto', 'board_relation');
  amt_col := public.freight_col(inv_board, 'totalamount');

  -- A. a freight task already carrying a Transport Invoice's number (typed or from a dispatch) becomes that invoice's task
  for inv in select * from board_items bi where bi.board_id = inv_board order by bi.created_at loop
    continue when exists (select 1 from tasks x where x.transport_invoice_item_id = inv.item_id);
    select * into t from tasks x
     where x.task_type = 'freight_bill_check' and x.transport_invoice_item_id is null and x.status <> 'cancelled'
       and (public.freight_norm(x.details->>'bill_no') = public.freight_norm(inv.name) or public.freight_norm(x.details->>'transport_invoice') = public.freight_norm(inv.name))
     order by x.created_at limit 1;
    if found then
      perform set_config('app.system_task', '1', true);
      update tasks set transport_invoice_item_id = inv.item_id, details = details || jsonb_build_object('transport_invoice', inv.name) where id = t.id;
      perform set_config('app.system_task', '', true);
      perform public.freight_link_invoice_cell(inv.item_id, t.id, t.title);
      perform public.task_log(t.id, 'system', null, inv.name, 'Linked to Transport Invoice ' || inv.name, null, 'invlink:' || t.id);
      linked := linked + 1;
      insert into _freight_report values ('linked_existing_task', t.task_no, 'task "' || t.title || '" is now the task of Transport Invoice ' || inv.name);
    end if;
  end loop;

  -- B. the freight rows made in the app (item ids app-N): a task for each one whose invoice exists
  if rel is not null then
    for f in select * from board_items bi where bi.board_id = frt_board and bi.item_id like 'app-%' order by bi.created_at loop
      inv_id := f.values->rel->'ids'->>0;
      select * into inv from board_items bi where bi.board_id = inv_board and bi.item_id = inv_id;
      if not found then
        insert into _freight_report values ('not_migrated_no_invoice', f.item_id, 'app-made row "' || f.name || '" has no valid Transport Invoice link');
        continue;
      end if;
      if exists (select 1 from tasks x where x.transport_invoice_item_id = inv.item_id) then
        insert into _freight_report values ('already_has_task', inv.name, 'row "' || f.name || '" not needed: the invoice already has a task');
        continue;
      end if;
      t := public.freight_make_task(inv.item_id, inv.name,
             case when amt_col is null then null else public.freight_num(inv.values->amt_col->>'text') end,
             case when buyer_col is null then null else inv.values->buyer_col->>'text' end);
      perform public.freight_link_invoice_cell(inv.item_id, t.id, t.title);
      made := made + 1;
      insert into _freight_report values ('task_created', t.task_no, 'for Transport Invoice ' || inv.name || ' (from archived row ' || f.item_id || ')'
        || case when t.buyer_id is null then '; no buyer matched' else '; buyer matched' end
        || case when t.assigned_to is null then '; no Person (needs manual assignment)' else '' end);
    end loop;

    -- C. the rows imported from monday stay as archive; the ones with no valid invoice link are listed
    for f in select * from board_items bi where bi.board_id = frt_board and bi.item_id not like 'app-%' order by bi.created_at loop
      inv_id := f.values->rel->'ids'->>0;
      if inv_id is not null and exists (select 1 from board_items bi where bi.board_id = inv_board and bi.item_id = inv_id) then
        arch_ok := arch_ok + 1;
      else
        insert into _freight_report values ('archived_unmatched', f.item_id, '"' || f.name || '" (' || to_char(f.created_at, 'YYYY-MM-DD') || '): no linked Transport Invoice; stays archived, not migrated');
      end if;
    end loop;
  end if;

  insert into _freight_report values ('summary_archived', arch_ok::text, 'monday-imported freight rows with a valid invoice link kept as archive (not migrated)');
  insert into _freight_report values ('summary_created', made::text, 'tasks created from app-made rows');
  insert into _freight_report values ('summary_linked', linked::text, 'existing freight tasks linked to their Transport Invoice');
  insert into _freight_report
    select 'needs_assignment', t2.task_no, '"' || t2.title || '": ' || coalesce(t2.details->>'needs_assignment_reason', 'assign a buyer and a Person')
      from tasks t2 where t2.task_type = 'freight_bill_check' and t2.transport_invoice_item_id is not null
        and coalesce((t2.details->>'needs_assignment')::boolean, false) and t2.assigned_to is null;
end $$;

notify pgrst, 'reload schema';

commit;

-- the migration report (the last result): what was created, linked, flagged and not migrated
select kind, ref, detail from _freight_report order by case when kind like 'summary%' then 2 else 1 end, kind, ref;
