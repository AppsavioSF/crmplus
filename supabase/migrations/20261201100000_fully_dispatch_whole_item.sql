-- Dispatch and Billing: three item statuses, Fully Dispatch without a sub-item (follows 20261126100000).
--
--  * An item's own status is only Draft, In Progress or Fully Dispatch. Partially Dispatch, Cancel and Return are the
--    statuses of its sub-items (entries), not of the item.
--      Draft          : not started
--      In Progress    : started, some quantity still to send
--      Fully Dispatch : nothing left to send (all sent, the rest cancelled, or a Return / a return on the confirmation)
--    An item cancelled outright (Cancel item, only possible before any dispatch) keeps its 'cancelled' status.
--  * Fully Dispatch as a choice sends the whole item in one go, only before anything is dispatched or cancelled. It adds
--    no sub-item: it is kept as one dispatch record marked whole_item, so commission invoices, the mill invoice task and
--    the reports keep working, and the app shows its details on the item.
--  * Every other dispatch is a Partially Dispatch sub-item, even when the parts add up to the whole (50 + 50 of 100).
--  * The lock (only a Return once the item is finished) follows the quantities, as before.
-- Items already sent whole in one plain entry (not merged, no cancel) are marked whole_item. Safe to run twice.

begin;

-- ---------------------------------------------------------------- the whole-item dispatch
alter table public.order_dispatches add column if not exists whole_item boolean not null default false;

create or replace function public.dispatch_whole_item_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare o orders;
begin
  select * into o from orders where id = new.order_id;
  if tg_op = 'UPDATE' and old.whole_item then
    if not new.whole_item or new.quantity is distinct from old.quantity then
      raise exception 'This item was sent whole as Fully Dispatch: its quantity cannot change.';
    end if;
    return new;
  end if;
  if new.whole_item then
    if new.merge_id is not null then
      raise exception 'A merged dispatch is added as Partially Dispatch entries.';
    end if;
    if new.quantity is distinct from o.quantity then
      raise exception 'Fully Dispatch sends the whole quantity (% %). Use Partially Dispatch to send part of it.', o.quantity, o.uom;
    end if;
    if exists (select 1 from order_dispatches d where d.order_id = new.order_id and d.id is distinct from new.id)
       or exists (select 1 from order_dispatch_adjustments a where a.order_id = new.order_id and a.kind = 'cancel') then
      raise exception 'Fully Dispatch is only possible before anything is dispatched or cancelled. Use Partially Dispatch.';
    end if;
  elsif tg_op = 'INSERT' and exists (select 1 from order_dispatches d where d.order_id = new.order_id and d.whole_item) then
    raise exception 'This item was sent whole as Fully Dispatch: nothing is left to dispatch.';
  end if;
  return new;
end
$$;

drop trigger if exists trg_od_a0_whole_item on public.order_dispatches;
create trigger trg_od_a0_whole_item
  before insert or update on public.order_dispatches
  for each row execute function public.dispatch_whole_item_guard();

-- ---------------------------------------------------------------- the item's status: Draft, In Progress, Fully Dispatch
-- (the signature orders_derive calls; p_returned = a return on the confirmation, p_ret_entries = returned quantity)
create or replace function public.order_dispatch_status(p_status text, p_qty numeric, p_disp numeric, p_returned boolean,
                                                        p_cancelled numeric default 0, p_ret_entries numeric default 0)
returns text language sql immutable set search_path = public as $$
  select case
    when p_status = 'cancelled' then 'cancelled'
    when p_returned or p_ret_entries > 0 then 'fully_dispatched'
    when p_disp + p_cancelled >= p_qty and p_disp + p_cancelled > 0 then 'fully_dispatched'
    when p_status in ('open_for_execution','closed','confirmed') then 'in_progress'
    else 'draft' end
$$;

-- ---------------------------------------------------------------- the lock follows the quantities
-- finished = something dispatched and dispatched + cancelled covers the quantity, or a return (entry or on the confirmation)
create or replace function public.order_is_fully_dispatched(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((select status <> 'cancelled'
                          and (returned_qty > 0
                               or exists (select 1 from sc_returns r where r.sc_id = orders.sales_confirmation_id)
                               or (dispatched_qty > 0 and dispatched_qty + cancelled_qty >= quantity))
                   from orders where id = p_order), false)
$$;

create or replace function public.orders_fully_dispatched_lock()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  derived text[] := array['updated_at', 'total_weight', 'order_value', 'buyer_commission', 'supplier_commission', 'total_amount',
                          'dispatched_qty', 'cancelled_qty', 'returned_qty', 'dispatch_status', 'is_duplicate', 'duplication_error'];
begin
  if coalesce(current_setting('app.refresh', true), '') = '1' then return new; end if;
  if old.status = 'cancelled'
     or not (old.returned_qty > 0
             or exists (select 1 from sc_returns r where r.sc_id = old.sales_confirmation_id)
             or (old.dispatched_qty > 0 and old.dispatched_qty + old.cancelled_qty >= old.quantity)) then
    return new;
  end if;
  if (to_jsonb(new) - derived) is distinct from (to_jsonb(old) - derived) then
    raise exception 'This item is Fully Dispatch and is locked. Only a Return entry can be added.';
  end if;
  return new;
end
$$;

revoke all on function public.order_is_fully_dispatched(uuid) from public, anon, authenticated;
revoke all on function public.orders_fully_dispatched_lock() from public, anon, authenticated;
revoke all on function public.dispatch_whole_item_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------- existing items
-- sent whole in one plain entry (not merged, no cancel): that entry is the item's Fully Dispatch, not a sub-item
update public.order_dispatches d
   set whole_item = true
 where not d.whole_item
   and d.merge_id is null
   and exists (select 1 from orders o where o.id = d.order_id and o.quantity = d.quantity)
   and not exists (select 1 from order_dispatches x where x.order_id = d.order_id and x.id <> d.id)
   and not exists (select 1 from order_dispatch_adjustments a where a.order_id = d.order_id and a.kind = 'cancel');

-- every item's status worked out again under the new rule
select set_config('app.refresh', '1', true);
update public.orders set updated_at = updated_at where status <> 'cancelled';
select set_config('app.refresh', '', true);

commit;
