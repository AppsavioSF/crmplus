-- Dispatch and Billing: an item and its sub-items balance to zero (follows 20261201130000).
--
-- The item counts +quantity; its sub-items count Partially Dispatch -, Return + (the goods come back), Cancel -.
-- So the balance still open is   quantity - dispatched + returned - cancelled
-- and a finished item balances to 0. Example, 100 bags: dispatch -60, return +10, cancel -50 (40 never sent + 10 returned).
--
--  * A Cancel cancels the whole balance: what was never sent and what came back.
--  * A Return cancels the balance with it (its automatic Cancel now includes the returned quantity).
--  * order_balance is that balance.
-- Items that already have a Return get the Cancel entry for their open balance, linked to their latest Return.
-- Safe to run twice.

begin;

-- ---------------------------------------------------------------- the balance
create or replace function public.order_balance(p_order uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select greatest(o.quantity - order_net_dispatched(o.id) + order_returned_qty(o.id) - order_cancelled(o.id), 0)
  from orders o where o.id = p_order
$$;

-- ---------------------------------------------------------------- a Cancel cancels the whole balance
create or replace function public.order_adjustment_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare o orders; others numeric; room numeric; item_cancel boolean := coalesce(current_setting('app.item_cancel', true), '') = '1';
begin
  if tg_op = 'DELETE' then
    select * into o from orders where id = old.order_id;
    if o.status is distinct from 'open_for_execution' then raise exception 'The order is not open for execution'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and (new.order_id is distinct from old.order_id or new.kind is distinct from old.kind) then
    raise exception 'An entry cannot be moved; remove it and add a new one';
  end if;
  select * into o from orders where id = new.order_id;
  if o.status is distinct from 'open_for_execution' and not (item_cancel and tg_op = 'INSERT' and new.kind = 'cancel') then
    raise exception 'The order must be Open for Execution first';
  end if;
  new.reason := nullif(btrim(new.reason), '');
  new.invoice_no := nullif(btrim(new.invoice_no), '');
  new.dispatch_id := null;
  if tg_op = 'INSERT' then
    new.entry_no := 'DSP-' || to_char(now(),'YYYY') || '-' || lpad(nextval('dispatch_seq')::text,4,'0');
  else
    new.entry_no := old.entry_no;
    new.from_return := old.from_return;
  end if;
  if new.kind = 'return' then
    new.from_return := null;
    select coalesce(sum(quantity),0) into others from order_dispatch_adjustments
      where order_id = new.order_id and kind = 'return' and id is distinct from new.id;
    if order_net_dispatched(new.order_id) <= 0 then raise exception 'Nothing has been dispatched, so there is nothing to return'; end if;
    if others + new.quantity > order_net_dispatched(new.order_id) then
      raise exception 'Returned quantity exceeds what was dispatched: % dispatched, % already returned', order_net_dispatched(new.order_id), others;
    end if;
  else
    select coalesce(sum(quantity),0) into others from order_dispatch_adjustments
      where order_id = new.order_id and kind = 'cancel' and id is distinct from new.id;
    -- the open balance: quantity - dispatched + returned - the other cancels
    room := o.quantity - order_net_dispatched(new.order_id) + order_returned_qty(new.order_id) - others;
    if room <= 0 then
      raise exception 'Nothing is left to cancel';
    end if;
    if tg_op = 'INSERT' and new.quantity is distinct from room then
      raise exception 'A Cancel entry cancels the whole open balance: % %', room, o.uom;
    end if;
    if new.quantity > room then
      raise exception 'Cancelled quantity exceeds the open balance: % % left', greatest(room, 0), o.uom;
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- a Return cancels the balance (incl. what came back)
create or replace function public.return_cancels_rest() returns trigger
language plpgsql security definer set search_path = public as $$
declare o orders; bal numeric;
begin
  if new.kind <> 'return' then return null; end if;
  select * into o from orders where id = new.order_id;
  bal := o.quantity - order_net_dispatched(new.order_id) + order_returned_qty(new.order_id) - order_cancelled(new.order_id);
  if bal > 0 then
    perform set_config('app.auto_cancel', '1', true);
    insert into order_dispatch_adjustments (order_id, kind, quantity, entry_date, reason, from_return, created_at)
    values (new.order_id, 'cancel', bal, new.entry_date,
            'Balance cancelled by return ' || coalesce(new.entry_no, ''), new.id, clock_timestamp());
    perform set_config('app.auto_cancel', '', true);
  end if;
  return null;
end $$;

revoke all on function public.return_cancels_rest() from public, anon, authenticated;

-- ---------------------------------------------------------------- items that already have a Return
do $$
declare r record; bal numeric;
begin
  for r in
    select o.id, o.quantity,
           (select a.id from order_dispatch_adjustments a where a.order_id = o.id and a.kind = 'return' order by a.created_at desc limit 1) as ret_id,
           (select a.entry_no from order_dispatch_adjustments a where a.order_id = o.id and a.kind = 'return' order by a.created_at desc limit 1) as ret_no,
           (select a.entry_date from order_dispatch_adjustments a where a.order_id = o.id and a.kind = 'return' order by a.created_at desc limit 1) as ret_date,
           (select a.created_at from order_dispatch_adjustments a where a.order_id = o.id and a.kind = 'return' order by a.created_at desc limit 1) as ret_at
      from orders o
     where o.status = 'open_for_execution'
       and exists (select 1 from order_dispatch_adjustments a where a.order_id = o.id and a.kind = 'return')
  loop
    bal := r.quantity - order_net_dispatched(r.id) + order_returned_qty(r.id) - order_cancelled(r.id);
    if bal > 0 then
      perform set_config('app.auto_cancel', '1', true);
      insert into order_dispatch_adjustments (order_id, kind, quantity, entry_date, reason, from_return, created_at)
      values (r.id, 'cancel', bal, r.ret_date, 'Balance cancelled by return ' || coalesce(r.ret_no, ''), r.ret_id, r.ret_at + interval '1 second');
      perform set_config('app.auto_cancel', '', true);
    end if;
  end loop;
end $$;

commit;
