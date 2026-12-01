-- Commission Invoices: each line carries its dispatch entry number (DSP-2026-0010), follows 20261125170000 (and the other 20261201 migrations).
--
-- A line is one dispatch entry (a Partially Dispatch sub-item, or an item sent whole as Fully Dispatch). Entries that have
-- no mill invoice number looked alike in the list and on the bill, so the line now keeps the entry's own number:
--   * commission_invoice_lines.entry_no   (a snapshot: it stays if the entry is removed after a cancel)
--   * commission_candidate_lines returns it (the create form shows it)
--   * create_commission_invoice stores it
--   * lines of invoices made before this get it from the entry they point at
--   * lines are numbered by date, order, then entry number (they used to fall back to a random id)
-- Cancel and Return entries are still never billed (as on monday). Safe to run twice.

begin;

alter table public.commission_invoice_lines add column if not exists entry_no text;

update public.commission_invoice_lines l
   set entry_no = od.dispatch_no
  from public.order_dispatches od
 where od.id = l.dispatch_id and l.entry_no is null;

-- ---------------------------------------------------------------- the billable lines, now with the entry number
drop function if exists public.commission_candidate_lines(uuid, text, uuid, date, date, text, numeric);
create or replace function public.commission_candidate_lines(
  p_company uuid, p_party_type text, p_party uuid, p_from date, p_to date,
  p_basis text default null, p_value numeric default null)
returns table(dispatch_id uuid, order_id uuid, order_no text, entry_no text, party_id uuid, party_name text, counterparty text, count_label text, invoice_no text, invoice_date date,
              quantity numeric, uom text, total_weight numeric, value numeric, basis text, rate numeric, amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (has_permission('order.read') or has_permission('order.manage')) then
    raise exception 'You need permission to view orders';
  end if;
  if p_party_type not in ('buyer', 'supplier') then raise exception 'Party type must be Buyer or Supplier'; end if;
  return query
  select x.dispatch_id, x.order_id, x.order_no, x.entry_no, x.party_id, x.party_name, x.counterparty, x.count_label, x.invoice_no, x.invoice_date, x.quantity, x.uom, x.total_weight,
         x.value, x.basis, x.rate, x.amount
  from (
    select od.id as dispatch_id, o.id as order_id, o.order_no, od.dispatch_no as entry_no,
           case when p_party_type = 'buyer' then o.buyer_id else o.supplier_id end as party_id,
           case when p_party_type = 'buyer' then bm.name else sm.name end as party_name,
           case when p_party_type = 'buyer' then sm.name else bm.name end as counterparty,
           coalesce(nullif(btrim(cm.name), ''), cm.display_name) as count_label,
           coalesce(nullif(btrim(od.invoice_no), ''), od.mill_invoice_no) as invoice_no,
           coalesce(od.invoice_date, o.invoice_date, od.mill_invoice_date, od.dispatch_date) as invoice_date,
           od.quantity, o.uom, od.total_weight, od.entry_value as value,
           case when p_basis is not null then p_basis
                when p_party_type = 'buyer' then o.buyer_comm_basis else o.supplier_comm_basis end as basis,
           case when p_basis is not null then p_value
                when p_party_type = 'buyer' then o.buyer_comm_value else o.supplier_comm_value end as rate,
           round(case when p_basis is not null
                      then trade_commission(p_basis, p_value, od.entry_value, o.uom, od.quantity, od.total_weight, o.bag_weight)
                      when p_party_type = 'buyer'
                      then coalesce(od.buyer_commission, trade_commission(o.buyer_comm_basis, o.buyer_comm_value, od.entry_value, o.uom, od.quantity, od.total_weight, o.bag_weight))
                      else coalesce(od.supplier_commission, trade_commission(o.supplier_comm_basis, o.supplier_comm_value, od.entry_value, o.uom, od.quantity, od.total_weight, o.bag_weight))
                 end, 2) as amount
    from order_dispatches od
    join orders o on o.id = od.order_id
    left join count_master cm on cm.id = o.count_id
    left join supplier_master sm on sm.id = o.supplier_id
    left join buyer_master bm on bm.id = o.buyer_id
    where o.company_id = p_company
      and o.status in ('open_for_execution', 'closed')
      and (p_party is null or (p_party_type = 'buyer' and o.buyer_id = p_party) or (p_party_type = 'supplier' and o.supplier_id = p_party))
      and coalesce(od.invoice_date, o.invoice_date, od.mill_invoice_date, od.dispatch_date) between p_from and p_to
      and not exists (select 1 from commission_invoice_lines l where l.dispatch_id = od.id and l.party_type = p_party_type and l.active)
      and not exists (select 1 from commission_invoices ci where ci.order_id = o.id and ci.is_legacy and ci.status <> 'cancelled')
  ) x
  where x.amount is not null
  order by x.invoice_date, x.order_no, x.entry_no, x.dispatch_id;
end $$;
revoke all on function public.commission_candidate_lines(uuid, text, uuid, date, date, text, numeric) from public, anon;
grant execute on function public.commission_candidate_lines(uuid, text, uuid, date, date, text, numeric) to authenticated;

-- ---------------------------------------------------------------- create an invoice, storing the entry number
create or replace function public.create_commission_invoice(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := nullif(p->>'company_id', '')::uuid;
  v_type    text := p->>'party_type';
  v_party   uuid := nullif(p->>'party_id', '')::uuid;
  v_from    date := nullif(p->>'period_from', '')::date;
  v_to      date := nullif(p->>'period_to', '')::date;
  v_date    date := coalesce(nullif(p->>'invoice_date', '')::date, (now() at time zone 'Asia/Kolkata')::date);
  v_basis   text := nullif(p->>'commission_basis', '');
  v_value   numeric := nullif(p->>'commission_value', '')::numeric;
  v_add     numeric := coalesce(nullif(p->>'add_amount', '')::numeric, 0);
  v_deduct  numeric := coalesce(nullif(p->>'deduct_amount', '')::numeric, 0);
  v_tds     numeric := coalesce(nullif(p->>'tds_amount', '')::numeric, 0);
  v_round   numeric := coalesce(nullif(p->>'round_off', '')::numeric, 0);
  v_ids     uuid[];
  v_found   int;
  v_total   numeric; v_bags numeric; v_net numeric;
  v_inv     uuid;
begin
  if not has_permission('order.manage') then raise exception 'You need the "Create and manage orders" permission'; end if;
  if v_company is null or not exists (select 1 from companies where id = v_company and is_active) then raise exception 'Choose an active Business Unit'; end if;
  if v_type not in ('buyer', 'supplier') then raise exception 'Party type must be Buyer or Supplier'; end if;
  if v_party is null then raise exception 'Choose the % party', v_type; end if;
  if v_type = 'buyer' and not exists (select 1 from buyer_master where id = v_party) then raise exception 'Buyer not found'; end if;
  if v_type = 'supplier' and not exists (select 1 from supplier_master where id = v_party) then raise exception 'Supplier not found'; end if;
  if v_from is null or v_to is null then raise exception 'Invoice From and To dates are required'; end if;
  if v_from > v_to then raise exception 'Invoice From date cannot be after the To date'; end if;
  if (v_basis is null) <> (v_value is null) then raise exception 'Give both the commission type and the commission value, or neither'; end if;
  if v_basis is not null and v_basis not in ('pct', 'per_kg', 'per_bag') then raise exception 'Commission type must be Percentage, KG or BAG'; end if;
  if v_value is not null and v_value < 0 then raise exception 'Commission value cannot be negative'; end if;
  if v_add < 0 or v_deduct < 0 or v_tds < 0 then raise exception 'Add, Deduct and TDS cannot be negative'; end if;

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

  v_net := v_total + v_add - v_deduct;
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
notify pgrst, 'reload schema';

commit;
