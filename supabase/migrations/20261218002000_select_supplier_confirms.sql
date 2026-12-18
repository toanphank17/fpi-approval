-- Tom (2026-12-18 17:29): choosing the recommended supplier IS the requester's confirmation; the reason is
-- still recorded but no longer needed to confirm. Includes the column changes of 20261218001900, so this file
-- alone brings the function up to date.

-- Save the whole comparison table at once. p_sheet = {"rows":[{"id","supplier_name","total","delivery","note"}...],
-- "selected": <row index or null>, "reason": text}. Returns {lock, ids} (ids by row position, null for empty rows).
create or replace function public.save_quotation_sheet(p_request uuid, p_lock_version int, p_sheet jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; ctx record; row jsonb; idx int := -1; v_name text; v_sup uuid; v_qid uuid;
        v_keep uuid[] := '{}'; v_sel_idx int; v_sel uuid; v_reason text; v_ids uuid[] := '{}'; v_dups int[] := '{}'; pr public.purchase_requests;
begin
  perform app.begin_correlation();
  r := app.lock_request(p_request, p_lock_version);
  if r.request_type <> 'purchase' then perform app.err('INVALID_REQUEST_TYPE'); end if;
  ctx := app.assert_fields_editable(p_request, array['quotations']);
  if jsonb_array_length(coalesce(p_sheet->'rows', '[]'::jsonb)) > 10 then perform app.err('INVALID_ACTION'); end if;
  for row in select * from jsonb_array_elements(coalesce(p_sheet->'rows', '[]'::jsonb)) loop
    idx := idx + 1;
    v_name := nullif(btrim(left(coalesce(row->>'supplier_name', ''), 200)), '');
    if v_name is null then
      v_ids := array_append(v_ids, null::uuid);
      continue;
    end if;
    select id into v_sup from public.suppliers where company_id = r.company_id and lower(name) = lower(v_name) order by is_active desc limit 1;
    if v_sup is null then
      insert into public.suppliers(company_id, code, name, created_by, created_from_request)
      values (r.company_id, 'SUP-' || upper(substr(md5(random()::text), 1, 6)), v_name, v_uid, p_request) returning id into v_sup;
    end if;
    -- the same supplier typed in two columns: keep the first, report the other (no error, so the rest still saves)
    if v_sup = any (select supplier_id from public.supplier_quotations where id = any(v_keep)) then
      v_ids := array_append(v_ids, null::uuid);
      v_dups := array_append(v_dups, idx);
      continue;
    end if;
    v_qid := nullif(row->>'id', '')::uuid;
    if v_qid is not null and (v_qid = any(v_keep)
        or not exists (select 1 from public.supplier_quotations where id = v_qid and request_id = p_request)) then v_qid := null; end if;
    if v_qid is null then
      select id into v_qid from public.supplier_quotations
       where request_id = p_request and supplier_id = v_sup and not (id = any(v_keep)) limit 1;
    end if;
    if v_qid is null then
      insert into public.supplier_quotations(request_id, supplier_id, vat_rate) values (p_request, v_sup, 0) returning id into v_qid;
    end if;
    update public.supplier_quotations set supplier_id = v_sup,
      manual_total = coalesce(nullif(regexp_replace(coalesce(row->>'total', ''), '[^0-9]', '', 'g'), '')::numeric, 0),
      delivery_lead_time = nullif(btrim(left(coalesce(row->>'delivery', ''), 200)), ''),
      notes = nullif(btrim(left(coalesce(row->>'note', ''), 1000)), ''),
      is_comparable = true, position = idx
    where id = v_qid;
    v_keep := array_append(v_keep, v_qid);
    v_ids := array_append(v_ids, v_qid);
  end loop;

  select * into pr from public.purchase_requests where request_id = p_request;
  if pr.selected_quotation_id is not null and not (pr.selected_quotation_id = any(v_keep)) then
    update public.purchase_requests set selected_quotation_id = null, quotation_confirmed_at = null, quotation_confirmed_by = null where request_id = p_request;
  end if;
  delete from public.supplier_quotations where request_id = p_request and not (id = any(v_keep));
  delete from public.suppliers s where s.created_from_request = p_request
    and not exists (select 1 from public.supplier_quotations q where q.supplier_id = s.id)
    and not exists (select 1 from public.payment_requests pq where pq.supplier_id = s.id);

  -- the recommended supplier is the requester's call (business rule)
  if ctx.party = 'requester' and r.requester_id = v_uid then
    v_sel_idx := nullif(p_sheet->>'selected', '')::int;
    if v_sel_idx = any(v_dups) then v_sel_idx := null; end if;
    v_sel := case when v_sel_idx is not null and v_sel_idx >= 0 and v_sel_idx < coalesce(array_length(v_ids, 1), 0) then v_ids[v_sel_idx + 1] end;
    v_reason := nullif(btrim(left(coalesce(p_sheet->>'reason', ''), 1000)), '');
    update public.purchase_requests set selected_quotation_id = v_sel, selection_reason = v_reason,
      quotation_confirmed_at = case when v_sel is null then null
                                    when v_sel = pr.selected_quotation_id and pr.quotation_confirmed_at is not null then pr.quotation_confirmed_at
                                    else now() end,
      quotation_confirmed_by = case when v_sel is not null then v_uid end
    where request_id = p_request;
  end if;
  perform app.recalc_purchase(p_request);
  update public.requests set lock_version = lock_version + 1 where id = p_request returning lock_version into r.lock_version;
  return jsonb_build_object('lock', r.lock_version, 'ids', to_jsonb(v_ids), 'dups', to_jsonb(v_dups));
end $$;
revoke all on function public.save_quotation_sheet(uuid, int, jsonb) from public, anon;
grant execute on function public.save_quotation_sheet(uuid, int, jsonb) to authenticated;


-- drafts that already have a recommended supplier chosen count as confirmed
update public.purchase_requests pr set quotation_confirmed_at = now(), quotation_confirmed_by = r.requester_id
  from public.requests r
 where r.id = pr.request_id and pr.selected_quotation_id is not null and pr.quotation_confirmed_at is null
   and r.status in ('draft', 'returned');
