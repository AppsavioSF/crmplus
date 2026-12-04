-- Roles: close the gaps between the built roles and the agreed table of what each role can do
-- (shared roles page). The "Sales edit only their own records" rule waits for the lead.
--
--   1. Delete is its own right. Editing no longer includes deleting:
--        lead.delete, deal.delete, sc.delete, master.delete (buyers, suppliers, counts, transporters).
--      Admin and Manager hold all four; the Dispatch Coordinator also deletes Sales Confirmations.
--   2. commission.read: seeing commission invoices is its own right (not "see orders"), so Sales
--      no longer sees them. Admin, Manager, Dispatch Coordinator, Billing and Read-only hold it.
--   3. lead.read: seeing leads no longer comes with "see deals", so Billing doesn't see leads.
--      Dispatch Coordinator and Read-only get lead.read.
--   4. task.collections: Billing manages only the collection boards (commission invoice
--      delivery, payment collection, cheque collection, deposits), not every task board.
--   5. Sales add and edit transporters.
--   6. Password resets are written to the audit log (log_password_reset, called by the app
--      after an Admin resets a password).

begin;

-- 1-4. The new rights ---------------------------------------------------------
insert into public.permission_catalogue (key, label, group_name, hint, dangerous, sort_order) values
  ('lead.read',        'See leads',                                 'Leads',               'Open the leads register without changing it.', false, 14),
  ('lead.delete',      'Delete leads',                              'Leads',               'Remove a lead that has no deal.', true, 17),
  ('deal.delete',      'Delete deals',                              'Deals',               'Remove a Draft deal that has no Sales Confirmation.', true, 16),
  ('sc.delete',        'Delete sales confirmations',                'Sales confirmations', 'Remove a draft Sales Confirmation.', true, 19),
  ('master.delete',    'Delete buyers, suppliers, counts and transporters', 'Reference data', 'Remove master records. Adding and editing them is separate.', true, 73),
  ('commission.read',  'See commission invoices',                   'Money',               'Open commission invoices, their payments and PDFs.', false, 53),
  ('task.collections', 'Manage collection tasks',                   'Tasks',               'Create, assign and manage commission invoice delivery, payment and cheque collection tasks.', false, 62)
on conflict (key) do nothing;

insert into public.role_permissions (role, permission) values
  ('manager', 'lead.read'), ('manager', 'lead.delete'), ('manager', 'deal.delete'), ('manager', 'sc.delete'),
  ('manager', 'master.delete'), ('manager', 'commission.read'),
  ('sales', 'transport.manage'),
  ('dispatch', 'lead.read'), ('dispatch', 'commission.read'), ('dispatch', 'sc.delete'),
  ('billing', 'commission.read'), ('billing', 'task.collections'),
  ('readonly', 'lead.read'), ('readonly', 'commission.read')
on conflict do nothing;

-- Billing works the collection boards only, not every task.
delete from public.role_permissions where role = 'billing' and permission in ('task.read', 'task.manage');

-- 1. Delete rights ------------------------------------------------------------
drop policy if exists leads_delete on public.leads;
create policy leads_delete on public.leads for delete using (public.has_permission('lead.delete'));

drop policy if exists deals_del on public.crm_deals;
create policy deals_del on public.crm_deals for delete
  using (status = 'new_deal' and sales_confirmation_id is null and public.has_permission('deal.delete'));

drop policy if exists sc_del on public.sales_confirmations;
create policy sc_del on public.sales_confirmations for delete
  using (public.has_permission('sc.delete') and status = 'draft');

-- buyers, suppliers and counts: one "write" rule becomes add + edit, with delete apart
drop policy if exists buyer_master_write on public.buyer_master;
drop policy if exists buyer_master_ins on public.buyer_master;
drop policy if exists buyer_master_upd on public.buyer_master;
drop policy if exists buyer_master_del on public.buyer_master;
create policy buyer_master_ins on public.buyer_master for insert with check (public.has_permission('buyer.manage'));
create policy buyer_master_upd on public.buyer_master for update using (public.has_permission('buyer.manage')) with check (public.has_permission('buyer.manage'));
create policy buyer_master_del on public.buyer_master for delete using (public.has_permission('master.delete'));

drop policy if exists supplier_master_write on public.supplier_master;
drop policy if exists supplier_master_ins on public.supplier_master;
drop policy if exists supplier_master_upd on public.supplier_master;
drop policy if exists supplier_master_del on public.supplier_master;
create policy supplier_master_ins on public.supplier_master for insert with check (public.has_permission('mill.manage'));
create policy supplier_master_upd on public.supplier_master for update using (public.has_permission('mill.manage')) with check (public.has_permission('mill.manage'));
create policy supplier_master_del on public.supplier_master for delete using (public.has_permission('master.delete'));

drop policy if exists count_master_write on public.count_master;
drop policy if exists count_master_ins on public.count_master;
drop policy if exists count_master_upd on public.count_master;
drop policy if exists count_master_del on public.count_master;
create policy count_master_ins on public.count_master for insert with check (public.has_permission('article.manage'));
create policy count_master_upd on public.count_master for update using (public.has_permission('article.manage')) with check (public.has_permission('article.manage'));
create policy count_master_del on public.count_master for delete using (public.has_permission('master.delete'));

drop policy if exists tr_del on public.transporters;
create policy tr_del on public.transporters for delete using (public.has_permission('master.delete'));

-- 2. Seeing commission invoices --------------------------------------------------
drop policy if exists ci_sel on public.commission_invoices;
create policy ci_sel on public.commission_invoices for select using (public.has_any_permission(array['commission.read', 'commission.manage']));
drop policy if exists cil_sel on public.commission_invoice_lines;
create policy cil_sel on public.commission_invoice_lines for select using (public.has_any_permission(array['commission.read', 'commission.manage']));
drop policy if exists cip_sel on public.commission_invoice_payments;
create policy cip_sel on public.commission_invoice_payments for select using (public.has_any_permission(array['commission.read', 'commission.manage']));
drop policy if exists cip_sel on public.commission_invoice_prints;
create policy cip_sel on public.commission_invoice_prints for select using (public.has_any_permission(array['commission.read', 'commission.manage']));

alter policy commission_invoices_storage_select on storage.objects
  using (bucket_id = 'commission-invoices' and public.has_any_permission(array['commission.read', 'commission.manage']));

-- the commission functions that read: "see orders" -> "see commission invoices"
do $$
declare r record; src text;
begin
  for r in select p.oid, p.proname from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('pending_commission_bills', 'commission_billable_parties', 'commission_candidate_lines', 'log_commission_invoice_print')
  loop
    src := pg_get_functiondef(r.oid);
    continue when position('order.' in src) = 0;   -- already changed
    src := replace(replace(src, $q$has_permission('order.read')$q$, $q$has_permission('commission.read')$q$),
                   $q$has_permission('order.manage')$q$, $q$has_permission('commission.manage')$q$);
    -- inside the function's own text the apostrophe is doubled
    src := replace(src, 'You need permission to view orders', 'Your role cannot see commission invoices');
    if position('order.' in src) > 0 then raise exception '%: still mentions an order permission', r.proname; end if;
    execute src;
  end loop;
end $$;

-- 3. Seeing leads ------------------------------------------------------------------
drop policy if exists leads_select on public.leads;
create policy leads_select on public.leads for select using (public.has_any_permission(array['lead.manage', 'lead.qualify', 'lead.read']));
drop policy if exists lead_documents_sel on public.lead_documents;
create policy lead_documents_sel on public.lead_documents for select using (public.has_any_permission(array['lead.manage', 'lead.qualify', 'lead.read']));
drop policy if exists lead_quotations_sel on public.lead_quotations;
create policy lead_quotations_sel on public.lead_quotations for select using (public.has_any_permission(array['lead.manage', 'lead.qualify', 'lead.read']));
drop policy if exists lead_quote_lines_sel on public.lead_quote_lines;
create policy lead_quote_lines_sel on public.lead_quote_lines for select using (public.has_any_permission(array['lead.manage', 'lead.qualify', 'lead.read']));
alter policy lead_documents_storage_select on storage.objects
  using (bucket_id = 'lead-documents' and public.has_any_permission(array['lead.manage', 'lead.qualify', 'lead.read']));
alter policy lead_quotations_storage_select on storage.objects
  using (bucket_id = 'lead-quotations' and public.has_any_permission(array['lead.manage', 'lead.qualify', 'lead.read']));

-- 4. Collection tasks ------------------------------------------------------------
-- Who manages a task of this type: task.manage for every board, task.collections for the collection ones.
create or replace function public.task_type_managed(p_type text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_permission('task.manage')
      or (public.has_permission('task.collections')
          and p_type in ('commission_invoice_delivery', 'payment_collection', 'cheque_collection', 'payment_deposit', 'mill_payment_deposit'));
$$;
revoke execute on function public.task_type_managed(text) from public, anon;
grant execute on function public.task_type_managed(text) to authenticated;

create or replace function public.task_can(p_task uuid, p_write boolean default false)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from tasks t
    where t.id = p_task
      and case when p_write
        then public.task_type_managed(t.task_type)
             or (public.has_permission('task.work') and (t.assigned_to = auth.uid() or t.accounts_staff_id = auth.uid()))
        else public.has_permission('task.read') or public.task_type_managed(t.task_type)
             or t.assigned_to = auth.uid() or t.accounts_staff_id = auth.uid() or t.created_by = auth.uid()
      end);
$$;

create or replace function public.task_assign_many(p_tasks uuid[], p_user uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if exists (select 1 from tasks where id = any (coalesce(p_tasks, '{}')) and not public.task_type_managed(task_type)) then
    raise exception 'Your role can''t assign tasks on this board';
  end if;
  update tasks set assigned_to = p_user where id = any (coalesce(p_tasks, '{}')) and assigned_to is distinct from p_user;
  get diagnostics n = row_count;
  return n;
end $$;

-- task_guard: "someone who manages tasks" now means "manages this task's board"
do $$
declare src text := pg_get_functiondef('public.task_guard()'::regprocedure);
begin
  if position('task_type_managed' in src) = 0 then
    if position($q$staff boolean := auth.uid() is not null and public.has_permission('task.manage');$q$ in src) = 0 then
      raise exception 'task_guard: the task.manage line was not found, nothing changed';
    end if;
    src := replace(src, $q$staff boolean := auth.uid() is not null and public.has_permission('task.manage');$q$,
                        $q$staff boolean := auth.uid() is not null and public.task_type_managed(new.task_type);$q$);
    execute src;
  end if;
end $$;

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks for select using (
  public.has_permission('task.read') or public.task_type_managed(task_type)
  or assigned_to = auth.uid() or accounts_staff_id = auth.uid() or created_by = auth.uid());
drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks for insert with check (
  public.task_type_managed(task_type) or (public.has_permission('task.work') and assigned_to = auth.uid()));
drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks for update
  using (public.task_type_managed(task_type) or (public.has_permission('task.work') and (assigned_to = auth.uid() or accounts_staff_id = auth.uid())))
  with check (public.task_type_managed(task_type) or (public.has_permission('task.work') and (assigned_to = auth.uid() or accounts_staff_id = auth.uid())));
drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks for delete using (public.task_type_managed(task_type));

drop policy if exists task_attachments_delete on public.task_attachments;
create policy task_attachments_delete on public.task_attachments for delete
  using (public.task_type_managed((select t.task_type from public.tasks t where t.id = task_id)));

-- cheques are collections throughout
drop policy if exists task_cheques_select on public.task_cheques;
create policy task_cheques_select on public.task_cheques for select using (
  public.has_any_permission(array['task.read', 'task.manage', 'task.collections'])
  or collected_by = auth.uid() or created_by = auth.uid() or (task_id is not null and public.task_can(task_id, false)));
drop policy if exists task_cheques_insert on public.task_cheques;
create policy task_cheques_insert on public.task_cheques for insert with check (
  public.has_any_permission(array['task.manage', 'task.collections']) or (public.has_permission('task.work') and collected_by = auth.uid()));
drop policy if exists task_cheques_update on public.task_cheques;
create policy task_cheques_update on public.task_cheques for update
  using (public.has_any_permission(array['task.manage', 'task.collections']) or (public.has_permission('task.work') and collected_by = auth.uid()))
  with check (public.has_any_permission(array['task.manage', 'task.collections']) or (public.has_permission('task.work') and collected_by = auth.uid()));
drop policy if exists task_cheques_delete on public.task_cheques;
create policy task_cheques_delete on public.task_cheques for delete using (public.has_any_permission(array['task.manage', 'task.collections']));

-- the collection dashboards: Billing sees them through task.collections too
do $$
declare r record; src text;
begin
  for r in select p.oid, p.proname from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname in ('collection_dashboard', 'collection_activity')
  loop
    src := pg_get_functiondef(r.oid);
    continue when position('task.collections' in src) > 0;
    if position($q$array['order.read', 'order.manage', 'task.read', 'task.manage']$q$ in src) = 0 then
      raise exception '%: permission list not found, nothing changed', r.proname;
    end if;
    src := replace(src, $q$array['order.read', 'order.manage', 'task.read', 'task.manage']$q$,
                        $q$array['order.read', 'order.manage', 'task.read', 'task.manage', 'task.collections']$q$);
    execute src;
  end loop;
end $$;

-- 6. Password resets in the audit log ----------------------------------------------
create or replace function public.log_password_reset(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can reset passwords'; end if;
  insert into public.audit_log (actor_id, actor_name, entity, entity_id, action, detail)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'user', p_user::text,
          'Reset password', (select name from public.profiles where id = p_user));
end $$;
revoke execute on function public.log_password_reset(uuid) from public, anon;
grant execute on function public.log_password_reset(uuid) to authenticated;

commit;
