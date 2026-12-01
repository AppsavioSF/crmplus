-- Dispatch and Billing: a cancelled item is Fully Dispatch with a Cancel sub-item for its quantity (follows 20261201110000).
--
--  * "Cancel item" (before any dispatch) now goes through cancel_dispatch_item: it adds a Cancel entry for everything still
--    open, then marks the item cancelled. The item's status reads Fully Dispatch, and the Cancel entry is its sub-item.
--  * The item keeps its internal 'cancelled' mark, so the rest works as before: a Sales Confirmation can be cancelled once
--    its items are, a cancelled item frees its confirmation line for a new item, and nothing more can be added to it.
--  * The two items cancelled before this change get their Cancel entry, dated the day they were cancelled.
-- Safe to run twice.

begin;

-- ---------------------------------------------------------------- the status: a cancelled item is Fully Dispatch
create or replace function public.order_dispatch_status(p_status text, p_qty numeric, p_disp numeric, p_returned boolean,
                                                        p_cancelled numeric default 0, p_ret_entries numeric default 0)
returns text language sql immutable set search_path = public as $$
  select case
    when p_status = 'cancelled' then 'fully_dispatched'
    when p_returned or p_ret_entries > 0 then 'fully_dispatched'
    when p_disp + p_cancelled >= p_qty and p_disp + p_cancelled > 0 then 'fully_dispatched'
    when p_status in ('open_for_execution','closed','confirmed') then 'in_progress'
    else 'draft' end
$$;

-- ---------------------------------------------------------------- the guards let the item's own cancel through
-- cancel entries: allowed on an item that is not started only while cancel_dispatch_item runs (app.item_cancel = '1')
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
  end if;
  if new.kind = 'return' then
    select coalesce(sum(quantity),0) into others from order_dispatch_adjustments
      where order_id = new.order_id and kind = 'return' and id is distinct from new.id;
    if order_net_dispatched(new.order_id) <= 0 then raise exception 'Nothing has been dispatched, so there is nothing to return'; end if;
    if others + new.quantity > order_net_dispatched(new.order_id) then
      raise exception 'Returned quantity exceeds what was dispatched: % dispatched, % already returned', order_net_dispatched(new.order_id), others;
    end if;
  else
    select coalesce(sum(quantity),0) into others from order_dispatch_adjustments
      where order_id = new.order_id and kind = 'cancel' and id is distinct from new.id;
    room := o.quantity - order_net_dispatched(new.order_id) - others;
    if new.quantity > room then
      raise exception 'Cancelled quantity exceeds what is left to dispatch: % % left', greatest(room, 0), o.uom;
    end if;
  end if;
  return new;
end $$;

-- the item: still no cancelling once something is dispatched or returned; its own Cancel entries are fine
create or replace function public.orders_cancel_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled'
     and exists (select 1 from order_dispatch_adjustments where order_id = old.id and kind = 'return') then
    raise exception 'Items with return entries cannot be cancelled';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- Cancel item
create or replace function public.cancel_dispatch_item(p_order uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare o orders; left_qty numeric;
begin
  if not has_permission('order.manage') then raise exception 'You need the "Create and manage orders" permission'; end if;
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'Item not found'; end if;
  if o.status = 'cancelled' then raise exception 'It is already cancelled'; end if;
  if o.status = 'closed' then raise exception 'A closed item cannot be cancelled'; end if;
  if exists (select 1 from order_dispatches where order_id = p_order) then
    raise exception 'Dispatches are already recorded against it';
  end if;
  left_qty := o.quantity - order_cancelled(p_order);
  perform set_config('app.item_cancel', '1', true);
  if left_qty > 0 then
    insert into order_dispatch_adjustments (order_id, kind, quantity, entry_date, reason)
    values (p_order, 'cancel', left_qty, (now() at time zone 'Asia/Kolkata')::date, coalesce(nullif(btrim(p_reason), ''), 'Item cancelled'));
  end if;
  update orders set status = 'cancelled' where id = p_order;
  perform set_config('app.item_cancel', '', true);
end
$$;

revoke all on function public.cancel_dispatch_item(uuid, text) from public, anon;
grant execute on function public.cancel_dispatch_item(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------- items cancelled before this change
select set_config('app.item_cancel', '1', true);
insert into public.order_dispatch_adjustments (order_id, kind, quantity, entry_date, reason, created_at)
select o.id, 'cancel', o.quantity - coalesce((select sum(a.quantity) from public.order_dispatch_adjustments a where a.order_id = o.id and a.kind = 'cancel'), 0),
       coalesce((o.cancelled_at at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date), 'Item cancelled',
       coalesce(o.cancelled_at, now())
  from public.orders o
 where o.status = 'cancelled'
   and not exists (select 1 from public.order_dispatches d where d.order_id = o.id)
   and o.quantity - coalesce((select sum(a.quantity) from public.order_dispatch_adjustments a where a.order_id = o.id and a.kind = 'cancel'), 0) > 0;
select set_config('app.item_cancel', '', true);

-- every item's status worked out again (the cancelled ones too)
select set_config('app.refresh', '1', true);
update public.orders set updated_at = updated_at;
select set_config('app.refresh', '', true);

commit;
