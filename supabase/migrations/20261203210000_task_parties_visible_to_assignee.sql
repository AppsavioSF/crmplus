-- Field Staff (and anyone else) can read the buyer or supplier of a task assigned to them.
--
-- My tasks shows each task's buyer name (tasks -> buyer_master). Reading buyer_master and
-- supplier_master needs a Leads / Deals / master-data right, which Field Staff don't have,
-- so their task cards showed no buyer. This adds a read rule limited to the parties on the
-- person's own tasks. It opens nothing else: no other buyers or suppliers, and the MD
-- contact numbers stay behind their own permission (party_md_contacts).

begin;

create or replace function public.party_on_my_task(p_kind text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.tasks t
    join public.profiles p on p.id = auth.uid() and p.is_active
    where t.assigned_to = auth.uid()
      and case p_kind when 'buyer' then t.buyer_id = p_id when 'supplier' then t.supplier_id = p_id else false end
  );
$$;

revoke execute on function public.party_on_my_task(text, uuid) from public, anon;
grant execute on function public.party_on_my_task(text, uuid) to authenticated;

drop policy if exists buyer_master_task_assignee on public.buyer_master;
create policy buyer_master_task_assignee on public.buyer_master for select to authenticated
  using (public.party_on_my_task('buyer', id));

drop policy if exists supplier_master_task_assignee on public.supplier_master;
create policy supplier_master_task_assignee on public.supplier_master for select to authenticated
  using (public.party_on_my_task('supplier', id));

commit;
