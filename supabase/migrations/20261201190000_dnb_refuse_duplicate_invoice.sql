-- Dispatch and Billing: a duplicate Invoice No. is refused instead of flagged.
--
-- Until now an item whose Invoice No. was already on another live item was saved and flagged (is_duplicate), and listed
-- under the board's "Duplicate Checks" group. That group is gone: the save is refused, so a duplicate cannot be made.
-- Same rule as before: the same Invoice No. (ignoring case and spaces) on another item that is not cancelled.
-- Only checked when the Invoice No. is set or changed, so an item already flagged before this change can still be
-- saved for other reasons; its flag stays until its Invoice No. is corrected. Safe to run twice.

begin;

create or replace function public.orders_duplicate_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare other text;
begin
  if tg_op = 'UPDATE' and new.invoice_no is not distinct from old.invoice_no then
    new.is_duplicate := old.is_duplicate; new.duplication_error := old.duplication_error;
    return new;
  end if;
  new.is_duplicate := false; new.duplication_error := null;
  if new.invoice_no is not null and btrim(new.invoice_no) <> '' then
    select o.order_no into other from orders o
     where o.id is distinct from new.id and o.status <> 'cancelled' and lower(btrim(o.invoice_no)) = lower(btrim(new.invoice_no))
     order by o.created_at limit 1;
    if other is not null then
      raise exception 'Invoice No. % is already on %. Use a different Invoice No.', btrim(new.invoice_no), other;
    end if;
  end if;
  return new;
end $$;

commit;
