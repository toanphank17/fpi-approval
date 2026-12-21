-- Tom (2026-12-21): a payment request can only follow the requester's OWN approved purchase request,
-- not somebody else's. Setting payment_own_purchase_only (default true) controls it.

insert into public.system_settings(key, value, description) values
  ('payment_own_purchase_only', 'true', 'A payment request may only be linked to a purchase request of the same requester')
on conflict (key) do nothing;

create or replace function app.trg_payment_own_purchase() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.related_purchase_request_id is not null
     and new.related_purchase_request_id is distinct from old.related_purchase_request_id
     and app.setting_bool('payment_own_purchase_only', true)
     and (select requester_id from public.requests where id = new.related_purchase_request_id)
         is distinct from (select requester_id from public.requests where id = new.request_id) then
    perform app.err('PURCHASE_NOT_YOURS');
  end if;
  return new;
end $$;

drop trigger if exists trg_payment_own_purchase on public.payment_requests;
create trigger trg_payment_own_purchase before update of related_purchase_request_id on public.payment_requests
  for each row execute function app.trg_payment_own_purchase();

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
    if p.related_purchase_request_id is null then v_errs := array_append(v_errs, 'PURCHASE_REFERENCE_REQUIRED'::text); end if;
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

