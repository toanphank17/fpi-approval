-- Tom (2026-12-25, corrects the PO-code change of 0035):
--  * When creating a purchase request the requester types the ĐNMH number: DNMH_YYMMDD_<THEP|THUNG|MAY|KHAC>_NNN,
--    e.g. DNMH_261225_THEP_001 (3-digit sequence, category = classification, unique).
--  * The PO code is an optional free-text field of the form (some purchases have no PO).
--  * A payment request may be linked to an approved purchase request (its data is filled in) or not.

-- 1) The PO code is optional free text again ------------------------------------------------------------------
drop trigger if exists trg_purchase_po_required on public.requests;
drop function if exists app.trg_purchase_po_required();
drop index if exists public.requests_po_code_purchase_uq;
drop function if exists public.suggest_po_code(text);
drop function if exists app.check_po_code(text, text, uuid);
drop trigger if exists trg_purchase_po_code on public.requests;
-- codes generated automatically on 2026-12-24/25 were not real PO numbers
update public.requests set po_code = null
 where po_code ~ '^[0-9]{6}_(THEP|THUNG|MAY|KHAC)_[0-9]{3}_(DNMH|DNTT)$';

drop function if exists public.set_po_code(uuid, text);
create or replace function public.set_po_code(p_request uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_code text := nullif(btrim(coalesce(p_code, '')), '');
begin
  select * into r from public.requests where id = p_request for update;
  if not found or r.request_type <> 'purchase' then perform app.err('NOT_FOUND'); end if;
  if r.requester_id <> v_uid then perform app.err('NOT_AUTHORIZED'); end if;
  if r.status not in ('draft', 'returned') then perform app.err('REQUEST_NOT_EDITABLE'); end if;
  if char_length(coalesce(v_code, '')) > 60 then perform app.err('VALIDATION_FAILED', 'po_code'); end if;
  if v_code is not distinct from r.po_code then return; end if;
  update public.requests set po_code = v_code where id = p_request;
  perform app.audit('request.po_code_set', 'request', p_request, p_request, r.current_revision, null,
    jsonb_build_object('po_code', r.po_code), jsonb_build_object('po_code', v_code));
end $$;

-- a linked payment request shows the purchase's PO code
create or replace function app.trg_payment_po_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.requests set po_code = (select p.po_code from public.requests p where p.id = new.related_purchase_request_id)
   where id = new.request_id;
  return null;
end $$;
create or replace function app.trg_purchase_po_code_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.requests r set po_code = new.po_code
    from public.payment_requests pr where pr.request_id = r.id and pr.related_purchase_request_id = new.id and r.status in ('draft', 'returned');
  return null;
end $$;

-- 2) ĐNMH number typed by the requester ------------------------------------------------------------------------
create or replace function app.check_request_no(p_no text, p_class text, p_request uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_date date;
begin
  if p_no is null or btrim(p_no) = '' then perform app.err('REQUEST_NO_REQUIRED'); end if;
  if p_no !~ '^DNMH_[0-9]{6}_(THEP|THUNG|MAY|KHAC)_[0-9]{3}$' or split_part(p_no, '_', 4) = '000' then perform app.err('REQUEST_NO_FORMAT'); end if;
  begin
    v_date := to_date(split_part(p_no, '_', 2), 'YYMMDD');
    if to_char(v_date, 'YYMMDD') <> split_part(p_no, '_', 2) then perform app.err('REQUEST_NO_FORMAT'); end if;
  exception when others then
    if sqlerrm like 'FPI:%' then raise; end if;
    perform app.err('REQUEST_NO_FORMAT');
  end;
  if split_part(p_no, '_', 3) <> app.po_category(p_class) then perform app.err('REQUEST_NO_CATEGORY', app.po_category(p_class)); end if;
  if exists (select 1 from public.requests r where r.request_no = p_no and (p_request is null or r.id <> p_request)) then
    perform app.err('REQUEST_NO_TAKEN');
  end if;
end $$;

-- The next free number for today and the category: an example for the form (and the number given to copies).
create or replace function public.suggest_request_no(p_classification text) returns text
language sql stable security definer set search_path = '' as $$
  select x.prefix || lpad((coalesce(max(nullif(regexp_replace(r.request_no, '^.*_([0-9]{3})$', '\1'), r.request_no)::int), 0) + 1)::text, 3, '0')
    from (select 'DNMH_' || to_char((now() at time zone 'Asia/Ho_Chi_Minh')::date, 'YYMMDD') || '_' || app.po_category(coalesce(p_classification, 'other')) || '_' as prefix) x
    left join public.requests r on r.request_no like x.prefix || '%'
   group by x.prefix
$$;

create or replace function public.set_request_no(p_request uuid, p_no text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_no text := upper(btrim(coalesce(p_no, '')));
begin
  select * into r from public.requests where id = p_request for update;
  if not found or r.request_type <> 'purchase' then perform app.err('NOT_FOUND'); end if;
  if r.requester_id <> v_uid then perform app.err('NOT_AUTHORIZED'); end if;
  if r.status not in ('draft', 'returned') then perform app.err('REQUEST_NOT_EDITABLE'); end if;
  if v_no = r.request_no then return; end if;
  perform app.check_request_no(v_no, r.classification, r.id);
  update public.requests set request_no = v_no where id = p_request;
  perform app.audit('request.number_set', 'request', p_request, p_request, r.current_revision, null,
    jsonb_build_object('request_no', r.request_no), jsonb_build_object('request_no', v_no));
end $$;

drop function if exists public.create_request(text, uuid, uuid, text, text, text);
drop function if exists public.create_request(text, uuid, uuid, text, text);
create or replace function public.create_request(p_type text, p_company uuid, p_department uuid, p_title text,
  p_classification text default 'other', p_request_no text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); v_id uuid; v_date date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
        v_no text := nullif(upper(btrim(coalesce(p_request_no, ''))), ''); v_class text := coalesce(p_classification, 'other');
begin
  perform app.begin_correlation();
  if p_type not in ('purchase','payment') then perform app.err('INVALID_REQUEST_TYPE'); end if;
  if not app.has_permission('request.create', p_company, p_department) then perform app.err('NOT_AUTHORIZED'); end if;
  if not exists (select 1 from public.departments d where d.id = p_department and d.company_id = p_company and d.is_active) then
    perform app.err('INVALID_DEPARTMENT');
  end if;
  if p_type = 'purchase' then
    -- typed by the requester in the form; copies made by the system get the next free number (editable while a draft)
    v_no := coalesce(v_no, public.suggest_request_no(v_class));
    perform app.check_request_no(v_no, v_class, null);
  else
    v_no := app.next_request_no(p_type, v_date);
  end if;
  insert into public.requests(request_type, request_no, title, company_id, department_id, requester_id, classification, request_date)
  values (p_type, v_no, btrim(p_title), p_company, p_department, v_uid, v_class, v_date)
  returning id into v_id;
  if p_type = 'purchase' then insert into public.purchase_requests(request_id) values (v_id);
  else insert into public.payment_requests(request_id) values (v_id); end if;
  perform app.audit('request.created', 'request', v_id, v_id, 0, 'submission', null, jsonb_build_object('type', p_type, 'title', p_title, 'request_no', v_no));
  return v_id;
end $$;

revoke all on function public.create_request(text, uuid, uuid, text, text, text) from public, anon;
revoke all on function public.set_po_code(uuid, text) from public, anon;
revoke all on function public.set_request_no(uuid, text) from public, anon;
revoke all on function public.suggest_request_no(text) from public, anon;
revoke all on function app.check_request_no(text, text, uuid) from public, anon, authenticated;
grant execute on function public.create_request(text, uuid, uuid, text, text, text) to authenticated;
grant execute on function public.set_po_code(uuid, text) to authenticated;
grant execute on function public.set_request_no(uuid, text) to authenticated;
grant execute on function public.suggest_request_no(text) to authenticated;

-- 3) Payment requests: the link to an approved purchase request is optional ----------------------------------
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
    -- Tom (2026-12-21): a payment always follows an approved purchase request
    -- Tom (2026-12-25): linking an approved purchase request is optional
    if p.related_purchase_request_id is not null and app.setting_bool('payment_own_purchase_only', true)
       and (select requester_id from public.requests where id = p.related_purchase_request_id) is distinct from r.requester_id then
      v_errs := array_append(v_errs, 'PURCHASE_NOT_YOURS'::text);
    end if;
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

-- 4) Tom (2026-12-25): the ĐNMH A post-review is only a document check. It never holds up the signing flow: the
--    request is completed as soon as it is approved, and the check (no deadline) can be done at any time.
create or replace function app.open_post_review(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; wv record; v_company uuid; v_id uuid; v_role uuid;
begin
  select rq.*, wi.id as inst_id, wi.workflow_version_id into r from public.requests rq
    join public.workflow_instances wi on wi.id = rq.active_instance_id where rq.id = p_request;
  select * into wv from public.workflow_versions where id = r.workflow_version_id;
  if not wv.post_review_enabled or wv.post_review_role_id is null or r.request_type = 'purchase' then
    update public.requests set status = 'completed', completed_at = coalesce(completed_at, now()) where id = p_request;
  end if;
  if not wv.post_review_enabled or wv.post_review_role_id is null then return; end if;
  v_company := coalesce((select parent_company_id from public.companies where id = r.company_id), r.company_id);
  insert into public.post_reviews(request_id, instance_id, reviewer_role_id, reviewer_company_id, due_at)
  values (p_request, r.inst_id, wv.post_review_role_id, v_company, case when r.request_type = 'purchase' then null else now() + interval '7 days' end)
  on conflict (instance_id) do nothing returning id into v_id;
  if v_id is not null then
    for v_role in select ro.id from public.roles ro where ro.code in (select jsonb_array_elements_text(coalesce(
                    (select value from public.system_settings where key = 'post_review_roles'), '["fpi_team"]'::jsonb))) loop
      perform app.notify_role(v_role, v_company, p_request, 'post_review_required', 'post_review:' || v_id::text);
    end loop;
  end if;
end $$;

-- purchase requests already waiting on their post-review are completed now (the check stays open)
update public.requests r set status = 'completed', completed_at = coalesce(r.completed_at, now())
  from public.post_reviews pr
 where pr.request_id = r.id and pr.status = 'pending' and r.request_type = 'purchase' and r.status = 'approved';
update public.post_reviews pr set due_at = null
  from public.requests r where r.id = pr.request_id and r.request_type = 'purchase' and pr.status = 'pending';
