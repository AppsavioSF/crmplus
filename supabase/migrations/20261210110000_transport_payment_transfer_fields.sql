-- Transport payments: the bank-transfer details.
--   RTGS / NEFT: UTR (doc_no) + Bank (bank) + Transfer Date (transfer_date)
--   UPI:         UTR (doc_no) + UPI ID (upi_id)
-- Cheque keeps Cheque No. (doc_no), Bank (bank) and Cheque Date (cheque_date).

begin;

alter table public.transport_payments add column if not exists transfer_date date;
alter table public.transport_payments add column if not exists upi_id text;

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
  insert into public.transport_payments (receipt_no, payment_date, buyer_id, mode, amount, doc_no, bank, cheque_date, transfer_date, upi_id, remarks)
  values (
    v_no,
    coalesce(nullif(p->>'payment_date', '')::date, current_date),
    (p->>'buyer_id')::uuid,
    v_mode,
    v_amount,
    nullif(btrim(p->>'doc_no'), ''),
    nullif(btrim(p->>'bank'), ''),
    nullif(p->>'cheque_date', '')::date,
    nullif(p->>'transfer_date', '')::date,
    nullif(btrim(p->>'upi_id'), ''),
    nullif(btrim(p->>'remarks'), '')
  )
  returning id into v_id;

  insert into public.transport_payment_allocations (payment_id, invoice_item_id, amount)
  select v_id, x->>'invoice', (x->>'amount')::numeric
  from jsonb_array_elements(coalesce(p->'allocations', '[]'::jsonb)) x;

  return jsonb_build_object('id', v_id, 'receipt_no', v_no);
end $$;

revoke execute on function public.save_transport_payment(jsonb) from public, anon;
grant execute on function public.save_transport_payment(jsonb) to authenticated, service_role;

commit;
