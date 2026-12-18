-- Quotation comparison entered straight into the form cells, like the Excel template (Tom, 2026-12-18):
-- supplier name (free text; a new name is added to the supplier list), total payable, expected delivery, note,
-- recommended supplier and reason. A quotation entered this way carries its total directly (manual_total).

alter table public.supplier_quotations add column if not exists manual_total numeric(18,0) check (manual_total is null or manual_total >= 0);
-- suppliers added from a request's comparison table; removed again if the name was only a half-typed draft
alter table public.suppliers add column if not exists created_from_request uuid;
-- column order of the comparison table (Supplier 1, 2, 3 ...)
alter table public.supplier_quotations add column if not exists position int;

create or replace function app.recalc_purchase(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare q record; v_sub numeric(18,0); v_base numeric(18,0); v_vat numeric(18,0); v_est numeric(18,0); v_total numeric(18,0);
begin
  select coalesce(sum(subtotal), 0) into v_est from public.purchase_request_items where request_id = p_request;
  for q in select * from public.supplier_quotations where request_id = p_request loop
    if q.manual_total is not null then
      update public.supplier_quotations set subtotal = q.manual_total, vat_amount = 0, total_payable = q.manual_total where id = q.id;
    else
      select coalesce(sum(subtotal), 0) into v_sub from public.supplier_quotation_items where quotation_id = q.id;
      v_base := v_sub + q.freight_cost + q.other_cost;
      v_vat := round(v_base * q.vat_rate / 100, 0);
      update public.supplier_quotations set subtotal = v_sub, vat_amount = v_vat, total_payable = v_base + v_vat where id = q.id;
    end if;
  end loop;
  update public.purchase_requests set estimated_total = v_est where request_id = p_request;
  select coalesce(sq.total_payable, v_est) into v_total
    from public.purchase_requests pr left join public.supplier_quotations sq on sq.id = pr.selected_quotation_id
    where pr.request_id = p_request;
  update public.requests set total_amount = coalesce(v_total, 0) where id = p_request;
end $$;

-- Save the whole comparison table at once. p_sheet = {"rows":[{"id","supplier_name","total","delivery","note"}...],
-- "selected": <row index or null>, "reason": text}. Returns {lock, ids} (ids by row position, null for empty rows).
create or replace function public.save_quotation_sheet(p_request uuid, p_lock_version int, p_sheet jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; ctx record; row jsonb; idx int := -1; v_name text; v_sup uuid; v_qid uuid;
        v_keep uuid[] := '{}'; v_sel_idx int; v_sel uuid; v_reason text; v_ids uuid[] := '{}'; pr public.purchase_requests;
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
    v_qid := nullif(row->>'id', '')::uuid;
    if v_qid is not null and not exists (select 1 from public.supplier_quotations where id = v_qid and request_id = p_request) then v_qid := null; end if;
    if v_qid is null then select id into v_qid from public.supplier_quotations where request_id = p_request and supplier_id = v_sup; end if;
    if v_sup = any (select supplier_id from public.supplier_quotations where id = any(v_keep)) then perform app.err('DUPLICATE_SUPPLIER'); end if;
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
    v_sel := case when v_sel_idx is not null and v_sel_idx >= 0 and v_sel_idx < coalesce(array_length(v_ids, 1), 0) then v_ids[v_sel_idx + 1] end;
    v_reason := nullif(btrim(left(coalesce(p_sheet->>'reason', ''), 1000)), '');
    update public.purchase_requests set selected_quotation_id = v_sel, selection_reason = v_reason,
      quotation_confirmed_at = case when v_sel is not null and char_length(coalesce(v_reason, '')) >= 3 then now() end,
      quotation_confirmed_by = case when v_sel is not null and char_length(coalesce(v_reason, '')) >= 3 then v_uid end
    where request_id = p_request;
  end if;
  perform app.recalc_purchase(p_request);
  update public.requests set lock_version = lock_version + 1 where id = p_request returning lock_version into r.lock_version;
  return jsonb_build_object('lock', r.lock_version, 'ids', to_jsonb(v_ids));
end $$;
revoke all on function public.save_quotation_sheet(uuid, int, jsonb) from public, anon;
grant execute on function public.save_quotation_sheet(uuid, int, jsonb) to authenticated;

create or replace function app.validate_for_submit(p_request uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare r record; pr record; p record; v_errs text[] := '{}'; v_cnt int; v_items int; v_required int; v_threshold numeric; v_missing text[];
begin
  select * into r from public.requests where id = p_request;
  if char_length(coalesce(r.title, '')) < 3 then v_errs := array_append(v_errs, 'TITLE_REQUIRED'::text); end if;
  v_threshold := app.setting_numeric('routine_threshold_vnd', 50000000);
  if r.request_type = 'purchase' then
    select * into pr from public.purchase_requests where request_id = p_request;
    select count(*) into v_items from public.purchase_request_items where request_id = p_request;
    if v_items = 0 then v_errs := array_append(v_errs, 'ITEMS_REQUIRED'::text); end if;
    if pr.required_delivery_date is null then v_errs := array_append(v_errs, 'DELIVERY_DATE_REQUIRED'::text); end if;
    if pr.delivery_location is null then v_errs := array_append(v_errs, 'DELIVERY_LOCATION_REQUIRED'::text); end if;
    if pr.purpose is null then v_errs := array_append(v_errs, 'PURPOSE_REQUIRED'::text); end if;
    -- comparable = flagged comparable, every PR item priced (> 0), total > 0
    select count(*) into v_cnt from public.supplier_quotations q
      where q.request_id = p_request and q.is_comparable and q.total_payable > 0
        and (q.manual_total is not null or not exists (select 1 from public.purchase_request_items pi left join public.supplier_quotation_items qi
                          on qi.pr_item_id = pi.id and qi.quotation_id = q.id
                        where pi.request_id = p_request and coalesce(qi.unit_price, 0) <= 0));
    if pr.selected_quotation_id is null then
      if not pr.quotation_exception then v_errs := array_append(v_errs, 'SUPPLIER_NOT_SELECTED'::text); end if;
    elsif pr.quotation_confirmed_at is null then v_errs := array_append(v_errs, 'SUPPLIER_NOT_CONFIRMED'::text);
    end if;
    v_required := case when r.total_amount >= v_threshold then app.setting_numeric('min_quotations_at_or_above', 3)
                       else app.setting_numeric('min_quotations_below', 2) end;
    if v_cnt < v_required then
      if not (pr.quotation_exception and (select quotation_exception_enabled from public.companies where id = r.company_id)
              and char_length(coalesce(pr.quotation_exception_reason, '')) >= 10) then
        v_errs := array_append(v_errs, ('QUOTATIONS_INSUFFICIENT:' || v_cnt || '/' || v_required)::text);
      end if;
    end if;
  else
    select * into p from public.payment_requests where request_id = p_request;
    select count(*) into v_items from public.payment_request_items where request_id = p_request;
    if v_items = 0 then v_errs := array_append(v_errs, 'ITEMS_REQUIRED'::text); end if;
    if p.payment_purpose is null then v_errs := array_append(v_errs, 'PAYMENT_PURPOSE_REQUIRED'::text); end if;
    if p.beneficiary_name is null then v_errs := array_append(v_errs, 'BENEFICIARY_REQUIRED'::text); end if;
    if p.payment_method = 'bank_transfer' and (p.bank_account_no is null or p.bank_name is null) then
      v_errs := array_append(v_errs, 'BANK_DETAILS_REQUIRED'::text);
    end if;
    if p.payment_type = 'regular' and p.invoice_no is null then v_errs := array_append(v_errs, 'INVOICE_REQUIRED'::text); end if;
    if p.payment_due_date is null then v_errs := array_append(v_errs, 'DUE_DATE_REQUIRED'::text); end if;
  end if;
  if r.total_amount <= 0 then v_errs := array_append(v_errs, 'AMOUNT_REQUIRED'::text); end if;
  v_missing := app.missing_documents(p_request, 'submission');
  if array_length(v_missing, 1) > 0 then v_errs := v_errs || ('DOCUMENTS_MISSING:' || array_to_string(v_missing, ',')); end if;
  return v_errs;
end $$;
