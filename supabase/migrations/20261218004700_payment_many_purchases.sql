-- Tom (2026-12-31): one payment request (ĐNTT) can pay several approved purchase requests (ĐNMH), and only part of
-- one. Partial payment goes by money (Tom: a supplier may ask for 20-30%, or 200 of 500 boxes arrive): each linked
-- ĐNMH gets one payment line with an amount (the screen also takes a percentage) and a note on what it is for.
-- A ĐNTT may not go over what is left of each ĐNMH. Pending ĐNTTs count; drafts and rejected ones do not.
-- Setting payment_overpay_block = false turns the block off.

create table if not exists public.payment_purchase_links (
  payment_request_id uuid not null references public.payment_requests(request_id) on delete cascade,
  purchase_request_id uuid not null references public.requests(id),
  position int not null default 1,
  created_at timestamptz not null default now(),
  primary key (payment_request_id, purchase_request_id)
);
create index if not exists payment_purchase_links_purchase on public.payment_purchase_links(purchase_request_id);
alter table public.payment_purchase_links enable row level security;
drop policy if exists payment_purchase_links_read on public.payment_purchase_links;
create policy payment_purchase_links_read on public.payment_purchase_links for select to authenticated
  using (app.can_view_request(payment_request_id));
grant select on public.payment_purchase_links to authenticated;

-- the link each existing ĐNTT already has
insert into public.payment_purchase_links(payment_request_id, purchase_request_id, position)
select request_id, related_purchase_request_id, 1 from public.payment_requests where related_purchase_request_id is not null
on conflict do nothing;

alter table public.payment_request_items add column if not exists purchase_request_id uuid references public.requests(id);
-- lines of an existing linked ĐNTT belong to its ĐNMH
update public.payment_request_items i set purchase_request_id = p.related_purchase_request_id
  from public.payment_requests p where p.request_id = i.request_id and p.related_purchase_request_id is not null and i.purchase_request_id is null;

insert into public.system_settings(key, value, description) values
  ('payment_overpay_block', 'true'::jsonb, 'Block a payment request that goes over what is left of its purchase requests (false = allow)')
on conflict (key) do nothing;

-- payment requests that use up part of a purchase: everything sent, not drafts, rejected or archived ones
create or replace function app.payment_counts(p_status text) returns boolean language sql immutable as $$
  select p_status not in ('draft', 'rejected', 'archived', 'cancelled')
$$;

-- amount of a purchase request already in other payment requests (an older ĐNTT whose lines name no purchase counts in full)
create or replace function app.purchase_amount_used(p_purchase uuid, p_exclude_payment uuid default null) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when exists (select 1 from public.payment_request_items i where i.request_id = r.id and i.purchase_request_id is not null)
                           then (select coalesce(sum(i.amount), 0) from public.payment_request_items i where i.request_id = r.id and i.purchase_request_id = p_purchase)
                           else r.total_amount end), 0)
    from public.payment_purchase_links l join public.requests r on r.id = l.payment_request_id
   where l.purchase_request_id = p_purchase and r.id is distinct from p_exclude_payment and app.payment_counts(r.status)
$$;

-- what is left of a purchase request, for the payment editor
create or replace function public.purchase_remaining_amount(p_purchase uuid, p_payment uuid default null)
returns table(total numeric, used numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_view_request(p_purchase) then perform app.err('NOT_FOUND'); end if;
  return query select x.total_amount, app.purchase_amount_used(p_purchase, p_payment) from public.requests x where x.id = p_purchase;
end $$;

-- the same for a list of purchase requests (the ĐNMH choices on the payment editor); ones the caller can't read are left out
create or replace function public.purchases_remaining(p_purchases uuid[], p_payment uuid default null)
returns table(purchase_id uuid, total numeric, used numeric)
language sql stable security definer set search_path = '' as $$
  select x.id, x.total_amount, app.purchase_amount_used(x.id, p_payment)
    from public.requests x where x.id = any(p_purchases) and app.can_view_request(x.id)
$$;

revoke all on function public.purchases_remaining(uuid[], uuid) from public, anon;
grant execute on function public.purchases_remaining(uuid[], uuid) to authenticated;
revoke all on function public.purchase_remaining_amount(uuid, uuid) from public, anon;
grant execute on function public.purchase_remaining_amount(uuid, uuid) to authenticated;

create or replace function app.can_view_request_as(p_user uuid, p_request uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare r record; v_uid uuid := p_user;
begin
  if v_uid is null then return false; end if;
  if not exists (select 1 from public.profiles where id = v_uid and is_active) then return false; end if;
  select id, company_id, department_id, requester_id, status, submitted_at into r from public.requests where id = p_request;
  if not found then return false; end if;
  if r.requester_id = v_uid then return true; end if;
  -- a draft that was never submitted is private to its requester
  if r.status = 'draft' and r.submitted_at is null then return false; end if;
  if app.has_permission_for(v_uid, 'request.view_all') then return true; end if;
  if app.has_permission_for(v_uid, 'request.view_company', r.company_id, r.department_id) then return true; end if;
  -- participants: anyone who acted on, or is eligible for, a task of this request
  if exists (select 1 from public.approval_tasks t where t.request_id = p_request
             and (t.completed_by = v_uid or t.assignee_user_id = v_uid
                  or (t.assignee_role_id is not null and app.user_has_role(v_uid, t.assignee_role_id, t.assignee_company_id)))) then
    return true;
  end if;
  if exists (select 1 from public.post_reviews pr where pr.request_id = p_request
             and app.user_has_role(v_uid, pr.reviewer_role_id, pr.reviewer_company_id)) then
    return true;
  end if;
  -- a purchase request linked to a payment request can be read by whoever can read that payment request
  -- (approvers of the payment see the purchase form and its attachments; Tom, 2026-12-31)
  if exists (select 1 from public.payment_purchase_links l where l.purchase_request_id = p_request
             and app.can_view_request_as(v_uid, l.payment_request_id)) then
    return true;
  end if;
  return false;
end $$;

create or replace function public.save_payment_request(p_request uuid, p_lock_version int, p_data jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare r public.requests; v_keys text[]; it jsonb; v_line int := 0; v_ids uuid[] := '{}'; v_item uuid; v_pr uuid;
        v_prs uuid[]; v_pos int := 0; v_link uuid; v_amt numeric; v_lpr uuid;
begin
  perform app.require_user(); perform app.begin_correlation();
  r := app.lock_request(p_request, p_lock_version);
  if r.request_type <> 'payment' then perform app.err('INVALID_REQUEST_TYPE'); end if;
  select array_agg(case when k = 'purchase_ids' then 'related_purchase_request_id' else k end) into v_keys from jsonb_object_keys(p_data) k;
  if v_keys is null then return r.lock_version; end if;
  perform app.assert_fields_editable(p_request, v_keys);

  if p_data ? 'title' then update public.requests set title = btrim(p_data->>'title') where id = p_request; end if;
  if p_data ? 'classification' then update public.requests set classification = p_data->>'classification' where id = p_request; end if;
  if p_data ? 'department_id' then
    if not app.is_member(r.requester_id, r.company_id, (p_data->>'department_id')::uuid) then perform app.err('NOT_A_MEMBER'); end if;
    update public.requests set department_id = (p_data->>'department_id')::uuid where id = p_request;
  end if;
  -- Tom (2026-12-31): a payment may pay several approved purchase requests (or part of them)
  if p_data ? 'purchase_ids' then
    if jsonb_typeof(p_data->'purchase_ids') <> 'array' or jsonb_array_length(p_data->'purchase_ids') > 50 then perform app.err('INVALID_PURCHASE_REFERENCE'); end if;
    select array_agg(x::uuid order by o) into v_prs from jsonb_array_elements_text(p_data->'purchase_ids') with ordinality e(x, o);
    v_prs := coalesce(v_prs, '{}');
    foreach v_link in array v_prs loop
      if not exists (select 1 from public.requests x where x.id = v_link and x.request_type = 'purchase' and x.company_id = r.company_id
          and x.status in ('approved','in_execution','completed') and app.can_view_request(x.id)) then
        perform app.err('INVALID_PURCHASE_REFERENCE');
      end if;
    end loop;
    delete from public.payment_purchase_links where payment_request_id = p_request and not (purchase_request_id = any(v_prs));
    foreach v_link in array v_prs loop
      v_pos := v_pos + 1;
      insert into public.payment_purchase_links(payment_request_id, purchase_request_id, position) values (p_request, v_link, v_pos)
      on conflict (payment_request_id, purchase_request_id) do update set position = excluded.position;
    end loop;
    delete from public.request_relationships where from_request_id = p_request and relation_type = 'payment_for_purchase';
    insert into public.request_relationships(from_request_id, to_request_id, relation_type) select p_request, unnest(v_prs), 'payment_for_purchase';
    -- lines of purchases no longer linked go with them
    delete from public.payment_request_items where request_id = p_request and purchase_request_id is not null and not (purchase_request_id = any(v_prs));
    -- the first one stays the "related" request (PO code, archive folder)
    update public.payment_requests set related_purchase_request_id = v_prs[1] where request_id = p_request;
    if array_length(v_prs, 1) >= 1 then
      update public.requests set classification = (select classification from public.requests where id = v_prs[1]) where id = p_request;
    end if;
  end if;
  if p_data ? 'related_purchase_request_id' and not (p_data ? 'purchase_ids') then
    v_pr := nullif(p_data->>'related_purchase_request_id','')::uuid;
    if v_pr is not null and not exists (
      select 1 from public.requests x where x.id = v_pr and x.request_type = 'purchase' and x.company_id = r.company_id
        and x.status in ('approved','in_execution','completed') and app.can_view_request(x.id)) then
      perform app.err('INVALID_PURCHASE_REFERENCE');
    end if;
    delete from public.request_relationships where from_request_id = p_request and relation_type = 'payment_for_purchase';
    if v_pr is not null then
      insert into public.request_relationships(from_request_id, to_request_id, relation_type) values (p_request, v_pr, 'payment_for_purchase');
    end if;
    delete from public.payment_purchase_links where payment_request_id = p_request;
    if v_pr is not null then
      insert into public.payment_purchase_links(payment_request_id, purchase_request_id, position) values (p_request, v_pr, 1);
    end if;
  end if;
  if p_data ? 'supplier_id' and nullif(p_data->>'supplier_id','') is not null and not exists (
     select 1 from public.suppliers s where s.id = (p_data->>'supplier_id')::uuid and s.company_id = r.company_id) then
    perform app.err('INVALID_SUPPLIER');
  end if;
  update public.payment_requests set
    related_purchase_request_id = case when p_data ? 'related_purchase_request_id' and not (p_data ? 'purchase_ids') then v_pr else related_purchase_request_id end,
    po_reference = case when p_data ? 'po_reference' then nullif(btrim(p_data->>'po_reference'),'') else po_reference end,
    grn_reference = case when p_data ? 'grn_reference' then nullif(btrim(p_data->>'grn_reference'),'') else grn_reference end,
    invoice_no = case when p_data ? 'invoice_no' then nullif(btrim(p_data->>'invoice_no'),'') else invoice_no end,
    invoice_date = case when p_data ? 'invoice_date' then nullif(p_data->>'invoice_date','')::date else invoice_date end,
    payment_purpose = case when p_data ? 'payment_purpose' then nullif(btrim(p_data->>'payment_purpose'),'') else payment_purpose end,
    payment_type = case when p_data ? 'payment_type' then p_data->>'payment_type' else payment_type end,
    payment_due_date = case when p_data ? 'payment_due_date' then nullif(p_data->>'payment_due_date','')::date else payment_due_date end,
    payment_method = case when p_data ? 'payment_method' then p_data->>'payment_method' else payment_method end,
    beneficiary_name = case when p_data ? 'beneficiary_name' then nullif(btrim(p_data->>'beneficiary_name'),'') else beneficiary_name end,
    bank_account_no = case when p_data ? 'bank_account_no' then nullif(regexp_replace(p_data->>'bank_account_no', '\s', '', 'g'),'') else bank_account_no end,
    bank_name = case when p_data ? 'bank_name' then nullif(btrim(p_data->>'bank_name'),'') else bank_name end,
    supplier_id = case when p_data ? 'supplier_id' then nullif(p_data->>'supplier_id','')::uuid else supplier_id end,
    accounting_note = case when p_data ? 'accounting_note' then nullif(btrim(p_data->>'accounting_note'),'') else accounting_note end
  where request_id = p_request;

  if p_data ? 'items' then
    if jsonb_typeof(p_data->'items') <> 'array' or jsonb_array_length(p_data->'items') > 500 then perform app.err('INVALID_ITEMS'); end if;
    for it in select * from jsonb_array_elements(p_data->'items') loop
      v_line := v_line + 1;
      v_item := nullif(it->>'id','')::uuid;
      v_lpr := nullif(it->>'purchase_request_id','')::uuid;
      v_amt := (it->>'amount')::numeric;
      if v_lpr is not null and not exists (select 1 from public.payment_purchase_links l where l.payment_request_id = p_request and l.purchase_request_id = v_lpr) then
        perform app.err('INVALID_PURCHASE_REFERENCE');
      end if;
      if v_item is not null and exists (select 1 from public.payment_request_items where id = v_item and request_id = p_request) then
        update public.payment_request_items set line_no = v_line, description = btrim(it->>'description'),
          amount = v_amt, notes = nullif(btrim(it->>'notes'),''), purchase_request_id = v_lpr where id = v_item;
      else
        insert into public.payment_request_items(request_id, line_no, description, amount, notes, purchase_request_id)
        values (p_request, v_line, btrim(it->>'description'), v_amt, nullif(btrim(it->>'notes'),''), v_lpr)
        returning id into v_item;
      end if;
      v_ids := v_ids || v_item;
    end loop;
    delete from public.payment_request_items where request_id = p_request and not (id = any(v_ids));
  end if;
  -- an older client sends one related ĐNMH and plain lines: those lines belong to it
  if not (p_data ? 'purchase_ids') and (p_data ? 'related_purchase_request_id' or p_data ? 'items') then
    update public.payment_request_items i set purchase_request_id = null where i.request_id = p_request and i.purchase_request_id is not null
       and not exists (select 1 from public.payment_purchase_links l where l.payment_request_id = p_request and l.purchase_request_id = i.purchase_request_id);
    update public.payment_request_items i set purchase_request_id = p.related_purchase_request_id
      from public.payment_requests p where p.request_id = p_request and i.request_id = p_request
       and p.related_purchase_request_id is not null and i.purchase_request_id is null;
  end if;
  perform app.recalc_payment(p_request);
  update public.requests set lock_version = lock_version + 1 where id = p_request returning lock_version into r.lock_version;
  return r.lock_version;
end $$;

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
      v_errs := array_append(v_errs, 'SUPPLIER_NOT_SELECTED'::text);
    elsif pr.quotation_confirmed_at is null then v_errs := array_append(v_errs, 'SUPPLIER_NOT_CONFIRMED'::text);
    end if;
    v_required := case when r.total_amount >= v_threshold then app.setting_numeric('min_quotations_at_or_above', 3)
                       else app.setting_numeric('min_quotations_below', 2) end;
    if v_cnt < v_required then
      -- Tom (2026-12-30): with only one supplier the requester gives the reason; no quote at all is never enough
      if not (v_cnt >= 1 and pr.quotation_exception and char_length(btrim(coalesce(pr.quotation_exception_reason, ''))) >= 10) then
        v_errs := array_append(v_errs, ('QUOTATIONS_INSUFFICIENT:' || v_cnt || '/' || v_required)::text);
      end if;
    end if;
  else
    select * into p from public.payment_requests where request_id = p_request;
    select count(*) into v_items from public.payment_request_items where request_id = p_request;
    if v_items = 0 then v_errs := array_append(v_errs, 'ITEMS_REQUIRED'::text); end if;
    -- Tom (2026-12-21): a payment always follows an approved purchase request
    -- Tom (2026-12-25): linking an approved purchase request is optional
    if app.setting_bool('payment_own_purchase_only', true) and exists (
         select 1 from public.payment_purchase_links l join public.requests x on x.id = l.purchase_request_id
          where l.payment_request_id = p_request and x.requester_id is distinct from r.requester_id) then
      v_errs := array_append(v_errs, 'PURCHASE_NOT_YOURS'::text);
    end if;
    -- Tom (2026-12-31): several purchase requests on one payment must share the supplier and the classification
    if (select count(distinct q.supplier_id) from public.payment_purchase_links l
          join public.purchase_requests pr2 on pr2.request_id = l.purchase_request_id
          join public.supplier_quotations q on q.id = pr2.selected_quotation_id
         where l.payment_request_id = p_request) > 1 then
      v_errs := array_append(v_errs, 'PURCHASES_SUPPLIER_MIXED'::text);
    end if;
    if exists (select 1 from public.payment_purchase_links l join public.requests x on x.id = l.purchase_request_id
                where l.payment_request_id = p_request and x.classification is distinct from r.classification) then
      v_errs := array_append(v_errs, 'PURCHASES_CLASS_MIXED'::text);
    end if;
    -- each linked purchase request needs its amount, and no more than what is left of it
    if exists (select 1 from public.payment_purchase_links l where l.payment_request_id = p_request
               and not exists (select 1 from public.payment_request_items i where i.request_id = p_request and i.purchase_request_id = l.purchase_request_id)) then
      v_errs := array_append(v_errs, 'PURCHASE_AMOUNT_REQUIRED'::text);
    end if;
    if app.setting_bool('payment_overpay_block', true) then
      v_errs := v_errs || coalesce((select array_agg(distinct 'PAYMENT_EXCEEDS_REMAINING:' || x.request_no)
        from (select l.purchase_request_id pid, coalesce((select sum(i.amount) from public.payment_request_items i
                       where i.request_id = p_request and i.purchase_request_id = l.purchase_request_id), 0) amt
                from public.payment_purchase_links l where l.payment_request_id = p_request) u
        join public.requests x on x.id = u.pid
        where u.amt > x.total_amount - app.purchase_amount_used(u.pid, p_request)
          and exists (select 1 from public.payment_request_items i where i.request_id = p_request and i.purchase_request_id = u.pid)), '{}'::text[]);
    end if;
    if p.payment_purpose is null then v_errs := array_append(v_errs, 'PAYMENT_PURPOSE_REQUIRED'::text); end if;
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
