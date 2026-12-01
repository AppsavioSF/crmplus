-- Dispatch and Billing: the item's status is only Draft, In Progress or Fully Dispatch (follows 20261201100000).
-- An earlier draft of 20261201100000 made the item's status follow the last choice (Cancel / Return) through a 7-argument
-- order_dispatch_status and a "last entry" lookup in orders_derive. This puts orders_derive back on the 6-argument rule,
-- drops the 7-argument function and works every item's status out again. Safe to run twice.

begin;

create or replace function public.orders_derive() returns trigger
language plpgsql security definer set search_path = public as $$
declare ret boolean;
begin
  new.vehicle_no := nullif(btrim(new.vehicle_no), '');
  new.driver_phone := nullif(btrim(new.driver_phone), '');
  new.invoice_no := nullif(btrim(new.invoice_no), '');
  if new.final_rate is null then new.final_rate := new.supplier_rate; end if;
  new.total_weight := trade_total_weight(new.uom, new.quantity, new.bag_weight);
  new.order_value := new.total_weight * new.final_rate;
  new.buyer_commission := trade_commission(new.buyer_comm_basis, new.buyer_comm_value, new.order_value, new.uom, new.quantity, new.total_weight, new.bag_weight);
  new.supplier_commission := trade_commission(new.supplier_comm_basis, new.supplier_comm_value, new.order_value, new.uom, new.quantity, new.total_weight, new.bag_weight);
  new.total_amount := trade_total_amount(new.order_value, new.cgst_pct, new.insurance_pct, new.add_amount, new.deduct_amount);
  if tg_op = 'INSERT' then
    new.dispatched_qty := 0; new.cancelled_qty := 0; new.returned_qty := 0;
  else
    new.dispatched_qty := order_net_dispatched(new.id);
    new.cancelled_qty := order_cancelled(new.id);
    new.returned_qty := order_returned_qty(new.id);
  end if;
  select exists (select 1 from sc_returns r where r.sc_id = new.sales_confirmation_id) into ret;
  new.dispatch_status := order_dispatch_status(new.status, new.quantity, new.dispatched_qty, ret, new.cancelled_qty, new.returned_qty);
  return new;
end $$;

drop function if exists public.order_dispatch_status(text, numeric, numeric, boolean, numeric, numeric, text);

-- the three-status rule (the same as in 20261201100000), in case only the earlier draft ran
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

select set_config('app.refresh', '1', true);
update public.orders set updated_at = updated_at where status <> 'cancelled';
select set_config('app.refresh', '', true);

commit;
