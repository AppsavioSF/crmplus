-- Business Units: numbers kept in the old phone_numbers list are moved into Phone 1-3, the fields the form shows.
--
-- The form reads and saves phone_1, phone_2 and phone_3; nothing writes phone_numbers any more, so a number saved there
-- earlier showed as an empty phone field. Each number not already in Phone 1-3 goes into the next empty one, in the
-- form's format (+ country code + number; 10 digits = +91). The old list is left as it is.
-- Safe to run twice (a number already in Phone 1-3 is skipped).

begin;

do $$
declare
  c record; raw text; digits text; v text;
  p1 text; p2 text; p3 text;
begin
  for c in select id, phone_1, phone_2, phone_3, phone_numbers from public.companies
           where phone_numbers is not null and cardinality(phone_numbers) > 0 loop
    p1 := c.phone_1; p2 := c.phone_2; p3 := c.phone_3;
    foreach raw in array c.phone_numbers loop
      digits := regexp_replace(coalesce(raw, ''), '\D', '', 'g');
      v := case
             when digits = '' then null
             when btrim(raw) like '+%' then '+' || digits
             when length(digits) = 10 then '+91' || digits
             when length(digits) = 12 and digits like '91%' then '+' || digits
             else null
           end;
      continue when v is null or v !~ '^\+[0-9]{1,3}[0-9]{6,12}$';
      continue when v in (coalesce(p1, ''), coalesce(p2, ''), coalesce(p3, ''));
      if p1 is null then p1 := v;
      elsif p2 is null then p2 := v;
      elsif p3 is null then p3 := v;
      end if;
    end loop;
    if (p1, p2, p3) is distinct from (c.phone_1, c.phone_2, c.phone_3) then
      update public.companies set phone_1 = p1, phone_2 = p2, phone_3 = p3 where id = c.id;
    end if;
  end loop;
end $$;

commit;
