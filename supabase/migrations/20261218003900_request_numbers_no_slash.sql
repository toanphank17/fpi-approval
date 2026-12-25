-- Tom (2026-12-25): request numbers carry the date as YYMMDD, without "/": DNMH_261225_THEP_001.
--  * Purchase requests created before the typed number (ĐNMH_26/12/25_03) are renumbered to
--    DNMH_YYMMDD_<category>_NNN, in creation order per day and category, after any number already used.
--  * Payment requests: DNTT_YYMMDD_NNN (was ĐNTT_YY/MM/DD_NN), existing ones keep their sequence.

create or replace function app.next_request_no(p_type text, p_date date)
returns text language plpgsql security definer set search_path = '' as $$
declare v_no int;
begin
  insert into public.request_counters(request_type, counter_date, last_no) values (p_type, p_date, 1)
  on conflict (request_type, counter_date) do update set last_no = public.request_counters.last_no + 1
  returning last_no into v_no;
  return case p_type when 'purchase' then 'DNMH' else 'DNTT' end || '_' || to_char(p_date, 'YYMMDD') || '_' || lpad(v_no::text, 3, '0');
end $$;

do $$
declare x record; v_prefix text; v_no int;
begin
  for x in select id, classification, coalesce(request_date, created_at::date) as d from public.requests
            where request_type = 'purchase' and request_no like 'ĐNMH\_%/%/%' order by created_at loop
    v_prefix := 'DNMH_' || to_char(x.d, 'YYMMDD') || '_' || app.po_category(x.classification) || '_';
    select coalesce(max(nullif(regexp_replace(request_no, '^.*_([0-9]{3})$', '\1'), request_no)::int), 0) + 1 into v_no
      from public.requests where request_no like v_prefix || '%' and request_no ~ '_[0-9]{3}$';
    update public.requests set request_no = v_prefix || lpad(v_no::text, 3, '0') where id = x.id;
  end loop;
  update public.requests
     set request_no = 'DNTT_' || replace(split_part(request_no, '_', 2), '/', '') || '_' || lpad(split_part(request_no, '_', 3), 3, '0')
   where request_type = 'payment' and request_no like 'ĐNTT\_%/%/%';
end $$;
