-- Commission Invoices: fixes from the QA pass of 7 Dec 2026, follows 20261204110000. Safe to run twice.
--
--   1. create_commission_invoice
--        * a blank invoice date is refused (it used to become today silently) and so is a date in the future;
--          leaving the key out of the call still means today
--        * Add, Deduct, TDS and Round Off are rounded to 2 decimals, so the stored net is always what is printed
--        * limits: the percentage 100, KG / BAG value 9,99,999.99, Add / Deduct / TDS / Round Off 9,99,99,999.99
--          (a bigger number used to end in a raw "numeric field overflow")
--   2. delete_commission_payment
--        * removing a receipt from the invoice now also takes it off the Payment Collection follow-up, so the two screens agree:
--          the copy of the receipt is removed (or the "Already collected" line is lowered), the follow-up's collected amount goes down,
--          and a follow-up that was Done is reopened as To do while the invoice still has money pending
-- Nothing else changes.

begin;

-- ---------------------------------------------------------------- 1. create an invoice
create or replace function public.create_commission_invoice(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  today     date := (now() at time zone 'Asia/Kolkata')::date;
  v_company uuid := nullif(p->>'company_id', '')::uuid;
  v_type    text := p->>'party_type';
  v_party   uuid := nullif(p->>'party_id', '')::uuid;
  v_from    date := nullif(p->>'period_from', '')::date;
  v_to      date := nullif(p->>'period_to', '')::date;
  v_date    date := coalesce(nullif(p->>'invoice_date', '')::date, today);
  v_basis   text := nullif(p->>'commission_basis', '');
  v_value   numeric := nullif(p->>'commission_value', '')::numeric;
  v_add     numeric := round(coalesce(nullif(p->>'add_amount', '')::numeric, 0), 2);
  v_deduct  numeric := round(coalesce(nullif(p->>'deduct_amount', '')::numeric, 0), 2);
  v_tds     numeric := round(coalesce(nullif(p->>'tds_amount', '')::numeric, 0), 2);
  v_round   numeric := round(coalesce(nullif(p->>'round_off', '')::numeric, 0), 2);
  v_ids     uuid[];
  v_found   int;
  v_total   numeric; v_bags numeric; v_net numeric;
  v_inv     uuid;
begin
  if not has_permission('commission.manage') then raise exception 'Your role can''t change commission invoices or their payments.'; end if;
  if v_company is null or not exists (select 1 from companies where id = v_company and is_active) then raise exception 'Choose an active Business Unit'; end if;
  if v_type not in ('buyer', 'supplier') then raise exception 'Party type must be Buyer or Supplier'; end if;
  if v_party is null then raise exception 'Choose the % party', v_type; end if;
  if v_type = 'buyer' and not exists (select 1 from buyer_master where id = v_party) then raise exception 'Buyer not found'; end if;
  if v_type = 'supplier' and not exists (select 1 from supplier_master where id = v_party) then raise exception 'Supplier not found'; end if;
  if v_from is null or v_to is null then raise exception 'Invoice From and To dates are required'; end if;
  if v_from > v_to then raise exception 'Invoice From date cannot be after the To date'; end if;
  if p ? 'invoice_date' and nullif(p->>'invoice_date', '') is null then raise exception 'The invoice date is required'; end if;
  if v_date > today then raise exception 'The invoice date cannot be in the future'; end if;
  if (v_basis is null) <> (v_value is null) then raise exception 'Give both the commission type and the commission value, or neither'; end if;
  if v_basis is not null and v_basis not in ('pct', 'per_kg', 'per_bag') then raise exception 'Commission type must be Percentage, KG or BAG'; end if;
  if v_value is not null and v_value < 0 then raise exception 'Commission value cannot be negative'; end if;
  if v_basis = 'pct' and v_value > 100 then raise exception 'A commission percentage cannot be more than 100'; end if;
  if v_basis in ('per_kg', 'per_bag') and v_value > 999999.99 then raise exception 'The commission value cannot be more than 9,99,999.99'; end if;
  if v_add < 0 or v_deduct < 0 or v_tds < 0 then raise exception 'Add, Deduct and TDS cannot be negative'; end if;
  if v_add > 99999999.99 or v_deduct > 99999999.99 or v_tds > 99999999.99 or abs(v_round) > 99999999.99 then
    raise exception 'Add, Deduct, TDS and Round Off cannot be more than 9,99,99,999.99';
  end if;

  select array_agg(distinct x::uuid) into v_ids from jsonb_array_elements_text(coalesce(p->'dispatch_ids', '[]'::jsonb)) x;
  if v_ids is null or array_length(v_ids, 1) = 0 then raise exception 'Select at least one dispatch line'; end if;

  -- lock the entries so two people cannot bill the same line at the same moment
  perform 1 from order_dispatches where id = any (v_ids) order by id for update;

  select count(*), sum(c.amount), sum(c.quantity) into v_found, v_total, v_bags
  from commission_candidate_lines(v_company, v_type, v_party, v_from, v_to, v_basis, v_value) c
  where c.dispatch_id = any (v_ids);
  if v_found <> array_length(v_ids, 1) then
    raise exception 'Some selected lines can no longer be billed (already invoiced, or outside the Business Unit, party or dates). Reload the list and try again.';
  end if;

  v_net := round(v_total + v_add - v_deduct, 2);
  if v_net < 0 then raise exception 'The net amount cannot be negative (deduct is larger than the commission plus add)'; end if;
  if v_net = 0 then raise exception 'The net amount is 0: there is nothing to invoice (check the commission rate on the lines, or Add / Deduct)'; end if;

  begin
    insert into commission_invoices (invoice_date, company_id, buyer_id, supplier_id, party_type, period_from, period_to,
                                     commission_basis, commission_value, total_bags, commission_total, add_amount, deduct_amount,
                                     tds_amount, round_off, net_amount, amount, party_note, remarks, document_no)
    values (v_date, v_company, case when v_type = 'buyer' then v_party end, case when v_type = 'supplier' then v_party end,
            v_type, v_from, v_to, v_basis, v_value, v_bags, v_total, v_add, v_deduct, v_tds, v_round, v_net, v_net,
            nullif(btrim(coalesce(p->>'party_note', '')), ''), nullif(btrim(coalesce(p->>'remarks', '')), ''),
            nullif(btrim(coalesce(p->>'document_no', '')), ''))
    returning id into v_inv;

    insert into commission_invoice_lines (invoice_id, dispatch_id, order_id, party_type, sr_no, entry_no, counterparty, count_label, invoice_no, invoice_date,
                                          quantity, uom, total_weight, value, basis, rate, amount)
    select v_inv, c.dispatch_id, c.order_id, v_type,
           row_number() over (order by c.invoice_date, c.order_no, c.entry_no, c.dispatch_id)::int,
           c.entry_no, c.counterparty, c.count_label, c.invoice_no, c.invoice_date, c.quantity, c.uom, c.total_weight, c.value, c.basis, c.rate, c.amount
    from commission_candidate_lines(v_company, v_type, v_party, v_from, v_to, v_basis, v_value) c
    where c.dispatch_id = any (v_ids);
  exception when unique_violation then
    raise exception 'Some selected lines were invoiced a moment ago. Reload the list and try again.';
  end;
  return v_inv;
end $$;
revoke all on function public.create_commission_invoice(jsonb) from public, anon;
grant execute on function public.create_commission_invoice(jsonb) to authenticated;

-- ---------------------------------------------------------------- 2. remove a receipt, and take it off the follow-up too
create or replace function public.delete_commission_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  pay commission_invoice_payments; ci commission_invoices; tp task_payments; f record; ft tasks;
  left_unlinked numeric; touched uuid[] := '{}'; had_catch_up boolean;
begin
  if not has_permission('commission.manage') then raise exception 'Your role can''t change commission invoices or their payments.'; end if;
  select * into pay from commission_invoice_payments where id = p_payment;
  if not found then raise exception 'Payment not found'; end if;
  select * into ci from commission_invoices where id = pay.invoice_id for update;
  delete from commission_invoice_payments where id = p_payment;
  update commission_invoices
     set paid_amount  = coalesce((select sum(amount) from commission_invoice_payments where invoice_id = ci.id), 0),
         payment_mode = (select mode from commission_invoice_payments where invoice_id = ci.id order by paid_on desc, created_at desc limit 1)
   where id = ci.id;

  -- The Payment Collection follow-up shows the same money. Its copy of this receipt goes too (old per-order invoices post to the
  -- order instead and are left alone). If anything here fails the receipt is still removed; the follow-up can be corrected by hand.
  if not ci.is_legacy then
    begin
      if pay.task_payment_id is not null then
        -- a receipt copied to the follow-up when it was recorded (or recorded on the follow-up itself)
        select * into tp from task_payments where id = pay.task_payment_id;
        if found and tp.order_payment_id is null then
          perform set_config('app.task_payment', '1', true);
          delete from task_payments where id = tp.id;
          update tasks set amount_collected = greatest(amount_collected - tp.amount, 0) where id = tp.task_id;
          perform set_config('app.task_payment', '', true);
          touched := touched || tp.task_id;
        end if;
      else
        -- a receipt taken before the follow-up opened is inside its single "Already collected" line: lower that line to what is left
        for f in
          select fu.id from tasks fu join tasks d on d.id = fu.source_task_id
           where d.commission_invoice_id = ci.id and d.task_type = 'commission_invoice_delivery' and fu.task_type = 'payment_collection'
        loop
          select * into tp from task_payments
           where task_id = f.id and order_payment_id is null and notes like 'Already collected on commission invoice%'
           order by created_at limit 1;
          had_catch_up := found;
          if had_catch_up then
            left_unlinked := coalesce((select sum(amount) from commission_invoice_payments where invoice_id = ci.id and task_payment_id is null), 0);
            perform set_config('app.task_payment', '1', true);
            if left_unlinked > 0 then
              update task_payments set amount = left_unlinked where id = tp.id;
              update tasks set amount_collected = greatest(amount_collected - tp.amount + left_unlinked, 0) where id = f.id;
            else
              delete from task_payments where id = tp.id;
              update tasks set amount_collected = greatest(amount_collected - tp.amount, 0) where id = f.id;
            end if;
            perform set_config('app.task_payment', '', true);
            touched := touched || f.id;
          end if;
        end loop;
      end if;

      -- a follow-up that was closed because the invoice looked fully paid is open again while money is pending
      for f in select unnest(touched) as id loop
        select * into ft from tasks where id = f.id;
        if ft.status = 'done' and ft.amount_collected < ft.amount then
          perform set_config('app.system_task', '1', true);
          update tasks set status = 'todo' where id = ft.id;
          update tasks set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('pending_payment', true)
           where id = ft.source_task_id and task_type = 'commission_invoice_delivery';
          perform set_config('app.system_task', '', true);
          perform public.task_log(ft.id, 'comment', null, null, 'Reopened: a payment was removed from commission invoice ' || coalesce(ci.invoice_no, ''));
        end if;
      end loop;
    exception when others then
      perform set_config('app.task_payment', '', true);
      perform set_config('app.system_task', '', true);
    end;
  end if;
end $$;
revoke all on function public.delete_commission_payment(uuid) from public, anon;
grant execute on function public.delete_commission_payment(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
