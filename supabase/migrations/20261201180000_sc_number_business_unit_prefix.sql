-- Sales Confirmations made by hand get a business unit, and so the business unit prefix in their number.
--
-- Numbers are SC-<prefix>-<year>-<n> when the confirmation has a business unit (company_id), and were SC-<year>-<n>
-- without one; a confirmation made by hand had none. The form now has a Business Unit field (the home business unit
-- unless another is picked), and the database falls back to the home business unit when none is given, so every new
-- confirmation is numbered with a prefix. Its Dispatch and Billing items already fell back to the home business unit,
-- so billing is unchanged. Existing numbers are not changed: they may already be on documents sent out.
-- Safe to run twice.

begin;

do $$
declare def text;
begin
  select pg_get_functiondef('public.sc_derive()'::regprocedure) into def;
  if position('-- no business unit given: the home one' in def) = 0 then
    def := replace(def,
      'if new.company_id is not null then',
      E'-- no business unit given: the home one\n    if new.company_id is null then\n      select id into new.company_id from companies where is_home and is_active limit 1;\n    end if;\n    if new.company_id is not null then');
    if position('-- no business unit given: the home one' in def) = 0 then
      raise exception 'sc_derive did not have the expected numbering line; nothing changed';
    end if;
    execute def;
  end if;
end $$;

commit;
