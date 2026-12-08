-- Transport Payments: payments received against Transport Invoices (Pharma ERP style).
--
--   transport_payments              one row per payment received (receipt TR-001, ...)
--   transport_payment_allocations   how much of a payment goes to which invoice
--                                   (invoice = board_items.item_id on the Transport
--                                   Invoice board, 5027015093)
--
-- A payment is never deleted or edited after saving: a wrong one is cancelled with a
-- reason, so the history stays. Only adds; re-runnable.

begin;

create sequence if not exists public.transport_receipt_seq;

create table if not exists public.transport_payments (
  id            uuid primary key default gen_random_uuid(),
  receipt_no    text not null unique,
  payment_date  date not null,
  buyer_id      uuid not null references public.buyer_master (id),
  mode          text not null check (mode in ('Cash', 'Cheque', 'RTGS', 'NEFT', 'UPI')),
  amount        numeric(14, 2) not null check (amount > 0),
  doc_no        text,
  bank          text,
  cheque_date   date,
  remarks       text,
  status        text not null default 'active' check (status in ('active', 'cancelled')),
  cancel_reason text,
  cancelled_at  timestamptz,
  cancelled_by  uuid,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now()
);
create index if not exists transport_payments_buyer_idx on public.transport_payments (buyer_id, payment_date);

create table if not exists public.transport_payment_allocations (
  id              uuid primary key default gen_random_uuid(),
  payment_id      uuid not null references public.transport_payments (id) on delete cascade,
  invoice_item_id text not null,
  amount          numeric(14, 2) not null check (amount > 0),
  created_at      timestamptz not null default now()
);
create index if not exists transport_payment_alloc_invoice_idx on public.transport_payment_allocations (invoice_item_id);
create index if not exists transport_payment_alloc_payment_idx on public.transport_payment_allocations (payment_id);

-- same people as the Transport Invoice screen: read with order.read / order.manage, write with order.manage
alter table public.transport_payments enable row level security;
alter table public.transport_payment_allocations enable row level security;

drop policy if exists tp_sel on public.transport_payments;
create policy tp_sel on public.transport_payments for select to authenticated
  using (public.has_permission('order.read') or public.has_permission('order.manage'));
drop policy if exists tp_ins on public.transport_payments;
create policy tp_ins on public.transport_payments for insert to authenticated
  with check (public.has_permission('order.manage'));
drop policy if exists tp_upd on public.transport_payments;
create policy tp_upd on public.transport_payments for update to authenticated
  using (public.has_permission('order.manage')) with check (public.has_permission('order.manage'));

drop policy if exists tpa_sel on public.transport_payment_allocations;
create policy tpa_sel on public.transport_payment_allocations for select to authenticated
  using (public.has_permission('order.read') or public.has_permission('order.manage'));
drop policy if exists tpa_ins on public.transport_payment_allocations;
create policy tpa_ins on public.transport_payment_allocations for insert to authenticated
  with check (public.has_permission('order.manage'));

revoke all on public.transport_payments, public.transport_payment_allocations from anon;
grant select, insert on public.transport_payments to authenticated;
-- after saving, only the cancellation fields can change
grant update (status, cancel_reason, cancelled_at, cancelled_by) on public.transport_payments to authenticated;
grant select, insert on public.transport_payment_allocations to authenticated;
grant usage on sequence public.transport_receipt_seq to authenticated;

-- Saves a payment and its split over invoices in one go, with the next receipt number.
-- p: { payment_date, buyer_id, mode, amount, doc_no, bank, cheque_date, remarks,
--      allocations: [{ invoice, amount }] }
create or replace function public.save_transport_payment(p jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_id     uuid;
  v_no     text;
  v_amount numeric := nullif(p->>'amount', '')::numeric;
  v_mode   text := p->>'mode';
  v_sum    numeric := 0;
  a        jsonb;
begin
  if not public.has_permission('order.manage') then
    raise exception 'You do not have permission to record payments.';
  end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Enter an amount above 0.'; end if;
  if v_mode is null or v_mode not in ('Cash', 'Cheque', 'RTGS', 'NEFT', 'UPI') then raise exception 'Choose a mode of payment.'; end if;
  if nullif(p->>'buyer_id', '') is null then raise exception 'Choose a buyer.'; end if;
  if v_mode = 'Cheque' and coalesce(btrim(p->>'doc_no'), '') = '' then raise exception 'Enter the cheque number.'; end if;

  for a in select * from jsonb_array_elements(coalesce(p->'allocations', '[]'::jsonb)) loop
    if coalesce((a->>'amount')::numeric, 0) <= 0 then raise exception 'Each amount applied to an invoice must be above 0.'; end if;
    if not exists (select 1 from public.board_items where board_id = '5027015093' and item_id = a->>'invoice') then
      raise exception 'Invoice % no longer exists.', a->>'invoice';
    end if;
    v_sum := v_sum + (a->>'amount')::numeric;
  end loop;
  if v_sum > v_amount + 0.005 then
    raise exception 'The amounts applied to invoices (%) are more than the payment (%).', v_sum, v_amount;
  end if;

  v_no := 'TR-' || lpad(nextval('public.transport_receipt_seq')::text, 3, '0');
  insert into public.transport_payments (receipt_no, payment_date, buyer_id, mode, amount, doc_no, bank, cheque_date, remarks)
  values (
    v_no,
    coalesce(nullif(p->>'payment_date', '')::date, current_date),
    (p->>'buyer_id')::uuid,
    v_mode,
    v_amount,
    nullif(btrim(p->>'doc_no'), ''),
    nullif(btrim(p->>'bank'), ''),
    nullif(p->>'cheque_date', '')::date,
    nullif(btrim(p->>'remarks'), '')
  )
  returning id into v_id;

  insert into public.transport_payment_allocations (payment_id, invoice_item_id, amount)
  select v_id, x->>'invoice', (x->>'amount')::numeric
  from jsonb_array_elements(coalesce(p->'allocations', '[]'::jsonb)) x;

  return jsonb_build_object('id', v_id, 'receipt_no', v_no);
end $$;

-- Cancels a payment (it then no longer counts as paid); the reason is kept.
create or replace function public.cancel_transport_payment(p_id uuid, p_reason text) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not public.has_permission('order.manage') then
    raise exception 'You do not have permission to cancel payments.';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Give a reason for cancelling.'; end if;
  update public.transport_payments
     set status = 'cancelled', cancel_reason = btrim(p_reason), cancelled_at = now(), cancelled_by = auth.uid()
   where id = p_id and status = 'active';
  if not found then raise exception 'This payment is already cancelled or does not exist.'; end if;
end $$;

revoke execute on function public.save_transport_payment(jsonb) from public, anon;
grant execute on function public.save_transport_payment(jsonb) to authenticated, service_role;
revoke execute on function public.cancel_transport_payment(uuid, text) from public, anon;
grant execute on function public.cancel_transport_payment(uuid, text) to authenticated, service_role;

commit;
