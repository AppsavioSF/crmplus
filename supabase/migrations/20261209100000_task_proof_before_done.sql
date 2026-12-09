-- Tasks: proof is required before "Done" for everyone, and for Payment Collection too.
--
-- Found in the monday comparison sheet: Mark done worked without any proof on Mill Invoice
-- Delivery, Commission Invoice Delivery, Transport Freight Invoice and Payment Collection.
--
-- 1. The proof rule skipped anyone who manages the task's board. A manager or admin could close
--    a delivery with no photo. The rule now applies to every signed-in user; only the system
--    (the rules engine, which has no signed-in user, and the freight/commission automations that
--    set app.system_task) is exempt.
-- 2. Payment Collection had "proof not required", so Mark done always worked, even with nothing
--    collected. It now needs a proof, unless the amount is fully collected (a task closed by its
--    own payments is complete: the payment lines are the evidence, so the automatic close on a
--    full payment and the commission-invoice follow-up close are unchanged).
--
-- Safe to run twice.

do $$
declare src text := pg_get_functiondef('public.task_guard()'::regprocedure);
begin
  if position('payment_collection' in src) > 0 then
    return;
  end if;
  if src !~ 'if not system and not staff\s+and coalesce\(\(select requires_proof from task_types where key = new\.task_type\), false\)\s+and not exists' then
    raise exception 'task_guard: the proof check was not found, nothing changed';
  end if;
  src := regexp_replace(
    src,
    'if not system and not staff\s+and coalesce\(\(select requires_proof from task_types where key = new\.task_type\), false\)\s+and not exists',
    $q$if not system
         and (coalesce((select requires_proof from task_types where key = new.task_type), false)
              or (new.task_type = 'payment_collection' and not (new.amount > 0 and new.amount_collected >= new.amount)))
         and not exists$q$);
  execute src;
end $$;

-- A Payment Collection follow-up closed because its commission invoice is now fully paid is an automatic
-- close (the payment lines are the evidence), so it is marked as a system change and passes the proof rule.
do $$
declare src text := pg_get_functiondef('public.commission_invoice_close_followups(uuid)'::regprocedure);
begin
  if position('app.system_task' in src) > 0 then
    return;
  end if;
  if position($q$update tasks set status = 'done' where id = f.id;$q$ in src) = 0 then
    raise exception 'commission_invoice_close_followups: the follow-up close was not found, nothing changed';
  end if;
  src := replace(src, $q$update tasks set status = 'done' where id = f.id;$q$,
                      $q$perform set_config('app.system_task', '1', true);
        update tasks set status = 'done' where id = f.id;
        perform set_config('app.system_task', '', true);$q$);
  execute src;
end $$;
