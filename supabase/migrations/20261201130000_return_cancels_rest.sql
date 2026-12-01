-- Dispatch and Billing: a Cancel is for everything still left, and a Return cancels what is still left
-- (follows 20261201120000).
--
--  * A Cancel entry always cancels the whole quantity still left to send (quantity - dispatched - already cancelled), so
--    a Cancel finishes the item: it becomes Fully Dispatch.
--  * Adding a Return also cancels what is still left: a Cancel entry for it is added automatically, linked to the Return
--    (from_return). Removing that Return removes its Cancel entry with it.
-- In the app, sub-item quantities read + for Partially Dispatch and Return, and - for Cancel.
-- No existing item has a Return with quantity still left, so nothing needs back-filling. Safe to run twice.

begin;

alter table public.order_dispatch_adjustments
  add column if not exists from_return uuid references public.order_dispatch_adjustments(id) on delete cascade;

-- ---------------------------------------------------------------- a Cancel is for everything still left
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
    room := o.quantity - order_net_dispatched(new.order_id) - others;
    if room <= 0 then
      raise exception 'Nothing is left to cancel';
    end if;
    if tg_op = 'INSERT' and new.quantity is distinct from room then
      raise exception 'A Cancel entry cancels everything still left to send: % %', room, o.uom;
    end if;
    if new.quantity > room then
      raise exception 'Cancelled quantity exceeds what is left to dispatch: % % left', greatest(room, 0), o.uom;
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- a Return cancels what is still left
create or replace function public.return_cancels_rest() returns trigger
language plpgsql security definer set search_path = public as $$
declare o orders; left_qty numeric;
begin
  if new.kind <> 'return' then return null; end if;
  select * into o from orders where id = new.order_id;
  left_qty := o.quantity - order_net_dispatched(new.order_id) - order_cancelled(new.order_id);
  if left_qty > 0 then
    perform set_config('app.auto_cancel', '1', true);
    insert into order_dispatch_adjustments (order_id, kind, quantity, entry_date, reason, from_return, created_at)
    values (new.order_id, 'cancel', left_qty, new.entry_date,
            'Rest cancelled by return ' || coalesce(new.entry_no, ''), new.id, clock_timestamp());
    perform set_config('app.auto_cancel', '', true);
  end if;
  return null;
end $$;

drop trigger if exists trg_oda_return_cancels_rest on public.order_dispatch_adjustments;
create trigger trg_oda_return_cancels_rest
  after insert on public.order_dispatch_adjustments
  for each row execute function public.return_cancels_rest();

-- the lock of a finished item lets that automatic Cancel in, and lets it go with its Return
create or replace function public.adjustment_fully_dispatched_lock()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare k text := case when tg_op = 'DELETE' then old.kind else new.kind end;
begin
  if k = 'return' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'INSERT' and coalesce(current_setting('app.auto_cancel', true), '') = '1' and new.from_return is not null then
    return new;
  end if;
  if tg_op = 'DELETE' and old.from_return is not null
     and not exists (select 1 from order_dispatch_adjustments r where r.id = old.from_return) then
    return old;
  end if;
  if order_is_fully_dispatched(case when tg_op = 'DELETE' then old.order_id else new.order_id end) then
    raise exception 'This item is Fully Dispatch and is locked: cancel entries cannot be added, changed or removed. Only a Return entry can be added.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

revoke all on function public.return_cancels_rest() from public, anon, authenticated;
revoke all on function public.adjustment_fully_dispatched_lock() from public, anon, authenticated;

commit;
