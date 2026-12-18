-- Request editing, calculation, validation and snapshots

create or replace function app.all_fields(p_type text) returns text[] language sql immutable as $$
  select case p_type
    when 'purchase' then array['title','department_id','classification','required_delivery_date','delivery_location','purpose',
                               'items','quotations','quotation_exception']
    else array['title','department_id','classification','related_purchase_request_id','po_reference','grn_reference','invoice_no',
               'invoice_date','payment_purpose','payment_type','payment_due_date','payment_method','beneficiary_name',
               'bank_account_no','bank_name','supplier_id','items']
  end
$$;

-- Fields the current user may edit right now, and in which capacity
create or replace function app.editable_context(p_request uuid)
returns table(party text, fields text[], can_upload boolean, can_replace boolean, task_id uuid, stage_key text)
language plpgsql stable security definer set search_path = '' as $$
declare r record; v_uid uuid := auth.uid(); inst record; st record; t record;
begin
  select * into r from public.requests where id = p_request;
  if not found or v_uid is null then return; end if;
  if r.status = 'draft' and r.requester_id = v_uid then
    party := 'requester'; fields := app.all_fields(r.request_type); can_upload := true; can_replace := true;
    task_id := null; stage_key := 'submission'; return next; return;
  end if;
  if r.active_instance_id is null then return; end if;
  select * into inst from public.workflow_instances where id = r.active_instance_id;
  select * into st from public.workflow_stages where id = inst.current_stage_id;
  if r.status = 'returned' and st.stage_kind = 'submission' and r.requester_id = v_uid then
    party := 'requester';
    select coalesce(array_agg(fp.field_key), '{}') into fields from public.workflow_field_permissions fp
      where fp.stage_id = st.id and fp.party = 'requester';
    if not exists (select 1 from public.workflow_stage_permissions sp where sp.stage_id = st.id and sp.party = 'requester' and sp.permission = 'edit') then
      fields := '{}';
    end if;
    can_upload := exists (select 1 from public.workflow_stage_permissions sp where sp.stage_id = st.id and sp.party = 'requester' and sp.permission = 'upload');
    can_replace := exists (select 1 from public.workflow_stage_permissions sp where sp.stage_id = st.id and sp.party = 'requester' and sp.permission = 'replace_unlocked_file');
    task_id := null; stage_key := st.stage_key; return next; return;
  end if;
  if r.status in ('in_review','pending_approval') then
    select * into t from public.approval_tasks where instance_id = inst.id and status = 'pending';
    if found and app.can_act_on_task(t.id) then
      party := 'assignee';
      if exists (select 1 from public.workflow_stage_permissions sp where sp.stage_id = st.id and sp.party = 'assignee' and sp.permission = 'edit') then
        select coalesce(array_agg(fp.field_key), '{}') into fields from public.workflow_field_permissions fp
          where fp.stage_id = st.id and fp.party = 'assignee';
      else fields := '{}'; end if;
      can_upload := exists (select 1 from public.workflow_stage_permissions sp where sp.stage_id = st.id and sp.party = 'assignee' and sp.permission = 'upload');
      can_replace := exists (select 1 from public.workflow_stage_permissions sp where sp.stage_id = st.id and sp.party = 'assignee' and sp.permission = 'replace_unlocked_file');
      task_id := t.id; stage_key := st.stage_key; return next;
    end if;
  end if;
end $$;

create or replace function public.my_edit_context(p_request uuid)
returns table(party text, fields text[], can_upload boolean, can_replace boolean, task_id uuid, stage_key text)
language sql stable security definer set search_path = '' as $$
  select * from app.editable_context(p_request) where app.can_view_request(p_request)
$$;

create or replace function app.assert_fields_editable(p_request uuid, p_keys text[])
returns record language plpgsql security definer set search_path = '' as $$
declare ctx record; k text;
begin
  select * into ctx from app.editable_context(p_request) limit 1;
  if ctx.party is null then perform app.err('REQUEST_NOT_EDITABLE'); end if;
  foreach k in array p_keys loop
    if not (k = any(ctx.fields)) then perform app.err('FIELD_NOT_EDITABLE', k); end if;
  end loop;
  return ctx;
end $$;

create or replace function app.lock_request(p_request uuid, p_lock_version int)
returns public.requests language plpgsql security definer set search_path = '' as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_request for update;
  if not found or not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  if p_lock_version is not null and r.lock_version <> p_lock_version then perform app.err('CONCURRENT_MODIFICATION'); end if;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- Calculations (backend is the source of truth)
-- ---------------------------------------------------------------------------
create or replace function app.recalc_purchase(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare q record; v_sub numeric(18,0); v_base numeric(18,0); v_vat numeric(18,0); v_est numeric(18,0); v_total numeric(18,0);
begin
  select coalesce(sum(subtotal), 0) into v_est from public.purchase_request_items where request_id = p_request;
  for q in select * from public.supplier_quotations where request_id = p_request loop
    select coalesce(sum(subtotal), 0) into v_sub from public.supplier_quotation_items where quotation_id = q.id;
    v_base := v_sub + q.freight_cost + q.other_cost;
    v_vat := round(v_base * q.vat_rate / 100, 0);
    update public.supplier_quotations set subtotal = v_sub, vat_amount = v_vat, total_payable = v_base + v_vat where id = q.id;
  end loop;
  update public.purchase_requests set estimated_total = v_est where request_id = p_request;
  select coalesce(sq.total_payable, v_est) into v_total
    from public.purchase_requests pr left join public.supplier_quotations sq on sq.id = pr.selected_quotation_id
    where pr.request_id = p_request;
  update public.requests set total_amount = coalesce(v_total, 0) where id = p_request;
end $$;

create or replace function app.recalc_payment(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.requests set total_amount = (select coalesce(sum(amount), 0) from public.payment_request_items where request_id = p_request)
  where id = p_request;
end $$;

-- ---------------------------------------------------------------------------
-- Create
-- ---------------------------------------------------------------------------
create or replace function public.create_request(p_type text, p_company uuid, p_department uuid, p_title text, p_classification text default 'other')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); v_id uuid; v_date date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  perform app.begin_correlation();
  if p_type not in ('purchase','payment') then perform app.err('INVALID_REQUEST_TYPE'); end if;
  if not app.has_permission('request.create', p_company, p_department) then perform app.err('NOT_AUTHORIZED'); end if;
  if not app.is_member(v_uid, p_company, p_department) then perform app.err('NOT_A_MEMBER'); end if;
  if not exists (select 1 from public.departments d where d.id = p_department and d.company_id = p_company and d.is_active) then
    perform app.err('INVALID_DEPARTMENT');
  end if;
  insert into public.requests(request_type, request_no, title, company_id, department_id, requester_id, classification, request_date)
  values (p_type, app.next_request_no(p_type, v_date), btrim(p_title), p_company, p_department, v_uid, coalesce(p_classification, 'other'), v_date)
  returning id into v_id;
  if p_type = 'purchase' then insert into public.purchase_requests(request_id) values (v_id);
  else insert into public.payment_requests(request_id) values (v_id); end if;
  perform app.audit('request.created', 'request', v_id, v_id, 0, 'submission', null, jsonb_build_object('type', p_type, 'title', p_title));
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Save purchase request header + items
-- ---------------------------------------------------------------------------
create or replace function public.save_purchase_request(p_request uuid, p_lock_version int, p_data jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare r public.requests; ctx record; v_keys text[]; it jsonb; v_line int := 0; v_ids uuid[] := '{}'; v_item_id uuid;
begin
  perform app.require_user(); perform app.begin_correlation();
  r := app.lock_request(p_request, p_lock_version);
  if r.request_type <> 'purchase' then perform app.err('INVALID_REQUEST_TYPE'); end if;
  select array_agg(k) into v_keys from jsonb_object_keys(p_data) k;
  if v_keys is null then return r.lock_version; end if;
  ctx := app.assert_fields_editable(p_request, v_keys);

  if p_data ? 'title' then update public.requests set title = btrim(p_data->>'title') where id = p_request; end if;
  if p_data ? 'classification' then update public.requests set classification = p_data->>'classification' where id = p_request; end if;
  if p_data ? 'department_id' then
    if not app.is_member(r.requester_id, r.company_id, (p_data->>'department_id')::uuid) then perform app.err('NOT_A_MEMBER'); end if;
    update public.requests set department_id = (p_data->>'department_id')::uuid where id = p_request;
  end if;
  update public.purchase_requests set
    required_delivery_date = case when p_data ? 'required_delivery_date' then nullif(p_data->>'required_delivery_date','')::date else required_delivery_date end,
    delivery_location = case when p_data ? 'delivery_location' then nullif(btrim(p_data->>'delivery_location'),'') else delivery_location end,
    purpose = case when p_data ? 'purpose' then nullif(btrim(p_data->>'purpose'),'') else purpose end
  where request_id = p_request;

  if p_data ? 'items' then
    if jsonb_typeof(p_data->'items') <> 'array' or jsonb_array_length(p_data->'items') > 500 then perform app.err('INVALID_ITEMS'); end if;
    for it in select * from jsonb_array_elements(p_data->'items') loop
      v_line := v_line + 1;
      v_item_id := nullif(it->>'id','')::uuid;
      if v_item_id is not null and exists (select 1 from public.purchase_request_items where id = v_item_id and request_id = p_request) then
        update public.purchase_request_items set line_no = v_line, item_code = nullif(btrim(it->>'item_code'),''),
          item_name = btrim(it->>'item_name'), specification = nullif(btrim(it->>'specification'),''), unit = btrim(it->>'unit'),
          quantity = (it->>'quantity')::numeric, unit_price = coalesce(nullif(it->>'unit_price','')::numeric, 0), notes = nullif(btrim(it->>'notes'),'')
        where id = v_item_id;
      else
        insert into public.purchase_request_items(request_id, line_no, item_code, item_name, specification, unit, quantity, unit_price, notes)
        values (p_request, v_line, nullif(btrim(it->>'item_code'),''), btrim(it->>'item_name'), nullif(btrim(it->>'specification'),''),
                btrim(it->>'unit'), (it->>'quantity')::numeric, coalesce(nullif(it->>'unit_price','')::numeric, 0), nullif(btrim(it->>'notes'),''))
        returning id into v_item_id;
        -- every existing quotation gets a matching line (price to be filled in)
        insert into public.supplier_quotation_items(quotation_id, pr_item_id, quantity, unit_price)
        select q.id, v_item_id, (it->>'quantity')::numeric, 0 from public.supplier_quotations q where q.request_id = p_request;
      end if;
      v_ids := v_ids || v_item_id;
    end loop;
    delete from public.purchase_request_items where request_id = p_request and not (id = any(v_ids));
    -- keep quotation quantities aligned with the requested quantities
    update public.supplier_quotation_items qi set quantity = pi.quantity
      from public.purchase_request_items pi where pi.id = qi.pr_item_id and pi.request_id = p_request and qi.quantity <> pi.quantity;
    -- any change to items invalidates the requester's supplier confirmation
    update public.purchase_requests set quotation_confirmed_at = null, quotation_confirmed_by = null where request_id = p_request;
  end if;

  perform app.recalc_purchase(p_request);
  update public.requests set lock_version = lock_version + 1 where id = p_request returning lock_version into r.lock_version;
  return r.lock_version;
end $$;

-- ---------------------------------------------------------------------------
-- Supplier quotations (comparison)
-- ---------------------------------------------------------------------------
create or replace function public.save_quotation(p_request uuid, p_lock_version int, p_quotation jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.requests; v_id uuid; it jsonb; v_supplier uuid;
begin
  perform app.require_user(); perform app.begin_correlation();
  r := app.lock_request(p_request, p_lock_version);
  if r.request_type <> 'purchase' then perform app.err('INVALID_REQUEST_TYPE'); end if;
  perform app.assert_fields_editable(p_request, array['quotations']);
  v_supplier := (p_quotation->>'supplier_id')::uuid;
  if not exists (select 1 from public.suppliers s where s.id = v_supplier and s.company_id = r.company_id and s.is_active) then
    perform app.err('INVALID_SUPPLIER');
  end if;
  v_id := nullif(p_quotation->>'id','')::uuid;
  if v_id is not null and not exists (select 1 from public.supplier_quotations where id = v_id and request_id = p_request) then
    perform app.err('NOT_FOUND');
  end if;
  if v_id is null then
    insert into public.supplier_quotations(request_id, supplier_id) values (p_request, v_supplier) returning id into v_id;
  end if;
  update public.supplier_quotations set
    supplier_id = v_supplier,
    quotation_ref = nullif(btrim(p_quotation->>'quotation_ref'),''),
    quotation_date = nullif(p_quotation->>'quotation_date','')::date,
    contact_info = nullif(btrim(p_quotation->>'contact_info'),''),
    delivery_lead_time = nullif(btrim(p_quotation->>'delivery_lead_time'),''),
    payment_terms = nullif(btrim(p_quotation->>'payment_terms'),''),
    warranty = nullif(btrim(p_quotation->>'warranty'),''),
    freight_cost = coalesce(nullif(p_quotation->>'freight_cost','')::numeric, 0),
    other_cost = coalesce(nullif(p_quotation->>'other_cost','')::numeric, 0),
    vat_rate = coalesce(nullif(p_quotation->>'vat_rate','')::numeric, 10),
    is_comparable = coalesce((p_quotation->>'is_comparable')::boolean, true),
    notes = nullif(btrim(p_quotation->>'notes'),'')
  where id = v_id;
  for it in select * from jsonb_array_elements(coalesce(p_quotation->'items', '[]'::jsonb)) loop
    if not exists (select 1 from public.purchase_request_items pi where pi.id = (it->>'pr_item_id')::uuid and pi.request_id = p_request) then
      perform app.err('INVALID_ITEMS');
    end if;
    insert into public.supplier_quotation_items(quotation_id, pr_item_id, quantity, unit_price)
    select v_id, pi.id, pi.quantity, (it->>'unit_price')::numeric from public.purchase_request_items pi where pi.id = (it->>'pr_item_id')::uuid
    on conflict (quotation_id, pr_item_id) do update set unit_price = excluded.unit_price, quantity = excluded.quantity;
  end loop;
  -- make sure every PR item has a line on this quotation
  insert into public.supplier_quotation_items(quotation_id, pr_item_id, quantity, unit_price)
  select v_id, pi.id, pi.quantity, 0 from public.purchase_request_items pi where pi.request_id = p_request
  on conflict do nothing;
  update public.purchase_requests set quotation_confirmed_at = null, quotation_confirmed_by = null where request_id = p_request;
  perform app.recalc_purchase(p_request);
  update public.requests set lock_version = lock_version + 1 where id = p_request;
  return v_id;
end $$;

create or replace function public.delete_quotation(p_request uuid, p_lock_version int, p_quotation uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare r public.requests;
begin
  perform app.require_user(); perform app.begin_correlation();
  r := app.lock_request(p_request, p_lock_version);
  perform app.assert_fields_editable(p_request, array['quotations']);
  update public.purchase_requests set selected_quotation_id = null, quotation_confirmed_at = null, quotation_confirmed_by = null
    where request_id = p_request and selected_quotation_id = p_quotation;
  delete from public.supplier_quotations where id = p_quotation and request_id = p_request;
  if not found then perform app.err('NOT_FOUND'); end if;
  perform app.recalc_purchase(p_request);
  update public.requests set lock_version = lock_version + 1 where id = p_request returning lock_version into r.lock_version;
  return r.lock_version;
end $$;

-- Requester selects and confirms the recommended supplier (only the requester, per business rule)
create or replace function public.confirm_supplier_selection(p_request uuid, p_lock_version int, p_quotation uuid, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare r public.requests; v_uid uuid := app.require_user(); ctx record;
begin
  perform app.begin_correlation();
  r := app.lock_request(p_request, p_lock_version);
  ctx := app.assert_fields_editable(p_request, array['quotations']);
  if ctx.party <> 'requester' or r.requester_id <> v_uid then perform app.err('ONLY_REQUESTER_CONFIRMS_QUOTATION'); end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 3 then perform app.err('SELECTION_REASON_REQUIRED'); end if;
  if not exists (select 1 from public.supplier_quotations where id = p_quotation and request_id = p_request and is_comparable) then
    perform app.err('INVALID_QUOTATION');
  end if;
  update public.purchase_requests set selected_quotation_id = p_quotation, selection_reason = btrim(p_reason),
    quotation_confirmed_at = now(), quotation_confirmed_by = v_uid where request_id = p_request;
  perform app.recalc_purchase(p_request);
  perform app.audit('quotation.confirmed', 'supplier_quotation', p_quotation, p_request, r.current_revision, ctx.stage_key, null,
                    jsonb_build_object('reason', p_reason));
  update public.requests set lock_version = lock_version + 1 where id = p_request returning lock_version into r.lock_version;
  return r.lock_version;
end $$;

create or replace function public.set_quotation_exception(p_request uuid, p_lock_version int, p_enabled boolean, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare r public.requests;
begin
  perform app.require_user(); perform app.begin_correlation();
  r := app.lock_request(p_request, p_lock_version);
  perform app.assert_fields_editable(p_request, array['quotation_exception']);
  if p_enabled and not (select quotation_exception_enabled from public.companies where id = r.company_id) then
    perform app.err('QUOTATION_EXCEPTION_DISABLED');
  end if;
  if p_enabled and coalesce(char_length(btrim(p_reason)), 0) < 10 then perform app.err('EXCEPTION_REASON_REQUIRED'); end if;
  update public.purchase_requests set quotation_exception = p_enabled,
    quotation_exception_reason = case when p_enabled then btrim(p_reason) else null end where request_id = p_request;
  update public.requests set lock_version = lock_version + 1 where id = p_request returning lock_version into r.lock_version;
  return r.lock_version;
end $$;

-- ---------------------------------------------------------------------------
-- Save payment request
-- ---------------------------------------------------------------------------
create or replace function public.save_payment_request(p_request uuid, p_lock_version int, p_data jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare r public.requests; v_keys text[]; it jsonb; v_line int := 0; v_ids uuid[] := '{}'; v_item uuid; v_pr uuid;
begin
  perform app.require_user(); perform app.begin_correlation();
  r := app.lock_request(p_request, p_lock_version);
  if r.request_type <> 'payment' then perform app.err('INVALID_REQUEST_TYPE'); end if;
  select array_agg(k) into v_keys from jsonb_object_keys(p_data) k;
  if v_keys is null then return r.lock_version; end if;
  perform app.assert_fields_editable(p_request, v_keys);

  if p_data ? 'title' then update public.requests set title = btrim(p_data->>'title') where id = p_request; end if;
  if p_data ? 'classification' then update public.requests set classification = p_data->>'classification' where id = p_request; end if;
  if p_data ? 'department_id' then
    if not app.is_member(r.requester_id, r.company_id, (p_data->>'department_id')::uuid) then perform app.err('NOT_A_MEMBER'); end if;
    update public.requests set department_id = (p_data->>'department_id')::uuid where id = p_request;
  end if;
  if p_data ? 'related_purchase_request_id' then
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
  end if;
  if p_data ? 'supplier_id' and nullif(p_data->>'supplier_id','') is not null and not exists (
     select 1 from public.suppliers s where s.id = (p_data->>'supplier_id')::uuid and s.company_id = r.company_id) then
    perform app.err('INVALID_SUPPLIER');
  end if;
  update public.payment_requests set
    related_purchase_request_id = case when p_data ? 'related_purchase_request_id' then v_pr else related_purchase_request_id end,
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
      if v_item is not null and exists (select 1 from public.payment_request_items where id = v_item and request_id = p_request) then
        update public.payment_request_items set line_no = v_line, description = btrim(it->>'description'),
          amount = (it->>'amount')::numeric, notes = nullif(btrim(it->>'notes'),'') where id = v_item;
      else
        insert into public.payment_request_items(request_id, line_no, description, amount, notes)
        values (p_request, v_line, btrim(it->>'description'), (it->>'amount')::numeric, nullif(btrim(it->>'notes'),''))
        returning id into v_item;
      end if;
      v_ids := v_ids || v_item;
    end loop;
    delete from public.payment_request_items where request_id = p_request and not (id = any(v_ids));
  end if;
  perform app.recalc_payment(p_request);
  update public.requests set lock_version = lock_version + 1 where id = p_request returning lock_version into r.lock_version;
  return r.lock_version;
end $$;

-- ---------------------------------------------------------------------------
-- Snapshots, flags and validation
-- ---------------------------------------------------------------------------
create or replace function app.snapshot_request(p_request uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r record; v jsonb;
begin
  select * into r from public.requests where id = p_request;
  v := jsonb_build_object('request_no', r.request_no, 'title', r.title, 'company_id', r.company_id, 'department_id', r.department_id,
         'classification', r.classification, 'total_amount', r.total_amount, 'request_type', r.request_type);
  if r.request_type = 'purchase' then
    v := v || (select jsonb_build_object(
        'required_delivery_date', pr.required_delivery_date, 'delivery_location', pr.delivery_location, 'purpose', pr.purpose,
        'quotation_exception', jsonb_build_object('enabled', pr.quotation_exception, 'reason', pr.quotation_exception_reason),
        'items', coalesce((select jsonb_agg(jsonb_build_object('line_no', i.line_no, 'item_code', i.item_code, 'item_name', i.item_name,
                    'specification', i.specification, 'unit', i.unit, 'quantity', i.quantity, 'unit_price', i.unit_price,
                    'subtotal', i.subtotal, 'notes', i.notes) order by i.line_no)
                  from public.purchase_request_items i where i.request_id = p_request), '[]'::jsonb),
        'quotations', jsonb_build_object(
            'selected_quotation_id', pr.selected_quotation_id, 'selection_reason', pr.selection_reason,
            'list', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'supplier_id', q.supplier_id, 'supplier_name', s.name,
                      'freight_cost', q.freight_cost, 'other_cost', q.other_cost, 'vat_rate', q.vat_rate, 'subtotal', q.subtotal,
                      'vat_amount', q.vat_amount, 'total_payable', q.total_payable, 'is_comparable', q.is_comparable,
                      'lines', (select jsonb_agg(jsonb_build_object('item', pi.line_no, 'qty', qi.quantity, 'price', qi.unit_price) order by pi.line_no)
                                from public.supplier_quotation_items qi join public.purchase_request_items pi on pi.id = qi.pr_item_id
                                where qi.quotation_id = q.id)) order by q.created_at)
                    from public.supplier_quotations q join public.suppliers s on s.id = q.supplier_id where q.request_id = p_request), '[]'::jsonb)))
      from public.purchase_requests pr where pr.request_id = p_request);
  else
    v := v || (select jsonb_build_object(
        'related_purchase_request_id', p.related_purchase_request_id, 'po_reference', p.po_reference, 'grn_reference', p.grn_reference,
        'invoice_no', p.invoice_no, 'invoice_date', p.invoice_date, 'payment_purpose', p.payment_purpose, 'payment_type', p.payment_type,
        'payment_due_date', p.payment_due_date, 'payment_method', p.payment_method, 'beneficiary_name', p.beneficiary_name,
        'bank_account_no', p.bank_account_no, 'bank_name', p.bank_name, 'supplier_id', p.supplier_id, 'accounting_note', p.accounting_note,
        'items', coalesce((select jsonb_agg(jsonb_build_object('line_no', i.line_no, 'description', i.description, 'amount', i.amount, 'notes', i.notes) order by i.line_no)
                  from public.payment_request_items i where i.request_id = p_request), '[]'::jsonb))
      from public.payment_requests p where p.request_id = p_request);
  end if;
  v := v || jsonb_build_object('documents', coalesce((select jsonb_agg(jsonb_build_object('document_id', dv.document_id, 'version_no', dv.version_no,
           'category', dv.category, 'filename', dv.original_filename, 'sha256', dv.sha256) order by dv.uploaded_at)
         from public.document_versions dv join public.documents d on d.id = dv.document_id
         where dv.request_id = p_request and dv.status = 'active' and not d.is_removed), '[]'::jsonb));
  return v;
end $$;

-- Payment linkage summary for a purchase request (amounts in VND)
create or replace function app.purchase_payment_summary(p_purchase uuid, p_exclude_payment uuid default null)
returns table(approved_amount numeric, paid_total numeric, pending_total numeric, linked_count int)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
  select
    (select case when x.status in ('approved','in_execution','completed') then x.total_amount else 0 end from public.requests x where x.id = p_purchase),
    coalesce((select sum(rec.amount) from public.payment_records rec join public.payment_requests pq on pq.request_id = rec.request_id
              where pq.related_purchase_request_id = p_purchase and rec.status = 'confirmed'), 0)::numeric,
    coalesce((select sum(greatest(r.total_amount - coalesce((select sum(rec.amount) from public.payment_records rec
                                    where rec.request_id = r.id and rec.status = 'confirmed'), 0), 0))
              from public.requests r join public.payment_requests pq on pq.request_id = r.id
              where pq.related_purchase_request_id = p_purchase and r.id is distinct from p_exclude_payment
                and r.status in ('submitted','in_review','pending_approval','returned','approved','in_execution')), 0)::numeric,
    (select count(*)::int from public.payment_requests pq join public.requests r on r.id = pq.request_id
      where pq.related_purchase_request_id = p_purchase and r.status not in ('draft','rejected','archived'));
end $$;

create or replace function public.purchase_payment_summary(p_purchase uuid, p_exclude_payment uuid default null)
returns table(approved_amount numeric, paid_total numeric, pending_total numeric, linked_count int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_view_request(p_purchase) then perform app.err('NOT_FOUND'); end if;
  return query select * from app.purchase_payment_summary(p_purchase, p_exclude_payment);
end $$;

create or replace function app.doc_condition_met(p_request uuid, p_condition jsonb) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare r record; v_ptype text; v_exc boolean;
begin
  select * into r from public.requests where id = p_request;
  if p_condition ? 'payment_type' then
    select payment_type into v_ptype from public.payment_requests where request_id = p_request;
    if not (v_ptype = any(array(select jsonb_array_elements_text(p_condition->'payment_type')))) then return false; end if;
  end if;
  if p_condition ? 'classification' then
    if not (r.classification = any(array(select jsonb_array_elements_text(p_condition->'classification')))) then return false; end if;
  end if;
  if p_condition ? 'min_amount' and r.total_amount < (p_condition->>'min_amount')::numeric then return false; end if;
  if coalesce((p_condition->>'unless_quotation_exception')::boolean, false) then
    select quotation_exception into v_exc from public.purchase_requests where request_id = p_request;
    if coalesce(v_exc, false) then return false; end if;
  end if;
  return true;
end $$;

create or replace function app.missing_documents(p_request uuid, p_stage_key text) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(req.category order by req.category), '{}')
  from public.workflow_document_requirements req
  join public.requests r on r.id = p_request and r.request_type = req.request_type
  where req.is_active and req.is_required and req.stage_key = p_stage_key
    and app.doc_condition_met(p_request, req.condition)
    and not exists (select 1 from public.documents d join public.document_versions dv on dv.document_id = d.id and dv.status = 'active'
                    where d.request_id = p_request and d.category = req.category and not d.is_removed)
$$;

create or replace function public.document_checklist(p_request uuid)
returns table(category text, name_vi text, name_en text, stage_key text, is_required boolean, applies boolean, present boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  return query
  select req.category, dc.name_vi, dc.name_en, req.stage_key, req.is_required, app.doc_condition_met(p_request, req.condition),
         exists (select 1 from public.documents d join public.document_versions dv on dv.document_id = d.id and dv.status = 'active'
                 where d.request_id = p_request and d.category = req.category and not d.is_removed)
  from public.workflow_document_requirements req
  join public.document_categories dc on dc.code = req.category
  join public.requests r on r.id = p_request and r.request_type = req.request_type
  where req.is_active order by req.is_required desc, dc.sort_order;
end $$;

-- Risk flags shown to approvers (do not block on their own)
create or replace function public.request_flags(p_request uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r record; p record; v jsonb := '[]'::jsonb; v_dups text[]; s record;
begin
  if not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  select * into r from public.requests where id = p_request;
  if r.request_type = 'payment' then
    select * into p from public.payment_requests where request_id = p_request;
    if p.invoice_no is not null then
      select array_agg(x.request_no) into v_dups from public.requests x join public.payment_requests px on px.request_id = x.id
      where x.id <> p_request and x.company_id = r.company_id and x.status not in ('rejected','draft','archived')
        and lower(px.invoice_no) = lower(p.invoice_no)
        and (px.supplier_id is not distinct from p.supplier_id or px.beneficiary_name is not distinct from p.beneficiary_name);
      if v_dups is not null then v := v || jsonb_build_object('code', 'duplicate_invoice', 'refs', to_jsonb(v_dups)); end if;
    end if;
    if p.related_purchase_request_id is not null then
      select * into s from app.purchase_payment_summary(p.related_purchase_request_id, p_request);
      if s.paid_total + s.pending_total + r.total_amount > s.approved_amount then
        v := v || jsonb_build_object('code', 'exceeds_purchase_amount',
                   'excess', s.paid_total + s.pending_total + r.total_amount - s.approved_amount);
      end if;
    elsif p.payment_type = 'regular' then
      v := v || jsonb_build_object('code', 'no_purchase_reference');
    end if;
  else
    if (select quotation_exception from public.purchase_requests where request_id = p_request) then
      v := v || jsonb_build_object('code', 'quotation_exception');
    end if;
  end if;
  return v;
end $$;

-- Validation run at submission; returns a list of error codes (empty = OK)
create or replace function app.validate_for_submit(p_request uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare r record; pr record; p record; v_errs text[] := '{}'; v_cnt int; v_items int; v_required int; v_threshold numeric; v_missing text[];
begin
  select * into r from public.requests where id = p_request;
  if char_length(coalesce(r.title, '')) < 3 then v_errs := v_errs || 'TITLE_REQUIRED'; end if;
  v_threshold := app.setting_numeric('routine_threshold_vnd', 50000000);
  if r.request_type = 'purchase' then
    select * into pr from public.purchase_requests where request_id = p_request;
    select count(*) into v_items from public.purchase_request_items where request_id = p_request;
    if v_items = 0 then v_errs := v_errs || 'ITEMS_REQUIRED'; end if;
    if pr.required_delivery_date is null then v_errs := v_errs || 'DELIVERY_DATE_REQUIRED'; end if;
    if pr.delivery_location is null then v_errs := v_errs || 'DELIVERY_LOCATION_REQUIRED'; end if;
    if pr.purpose is null then v_errs := v_errs || 'PURPOSE_REQUIRED'; end if;
    -- comparable = flagged comparable, every PR item priced (> 0), total > 0
    select count(*) into v_cnt from public.supplier_quotations q
      where q.request_id = p_request and q.is_comparable and q.total_payable > 0
        and not exists (select 1 from public.purchase_request_items pi left join public.supplier_quotation_items qi
                          on qi.pr_item_id = pi.id and qi.quotation_id = q.id
                        where pi.request_id = p_request and coalesce(qi.unit_price, 0) <= 0);
    if pr.selected_quotation_id is null then
      if not pr.quotation_exception then v_errs := v_errs || 'SUPPLIER_NOT_SELECTED'; end if;
    elsif pr.quotation_confirmed_at is null then v_errs := v_errs || 'SUPPLIER_NOT_CONFIRMED';
    end if;
    v_required := case when r.total_amount >= v_threshold then app.setting_numeric('min_quotations_at_or_above', 3)
                       else app.setting_numeric('min_quotations_below', 2) end;
    if v_cnt < v_required then
      if not (pr.quotation_exception and (select quotation_exception_enabled from public.companies where id = r.company_id)
              and char_length(coalesce(pr.quotation_exception_reason, '')) >= 10) then
        v_errs := v_errs || ('QUOTATIONS_INSUFFICIENT:' || v_cnt || '/' || v_required);
      end if;
    end if;
  else
    select * into p from public.payment_requests where request_id = p_request;
    select count(*) into v_items from public.payment_request_items where request_id = p_request;
    if v_items = 0 then v_errs := v_errs || 'ITEMS_REQUIRED'; end if;
    if p.payment_purpose is null then v_errs := v_errs || 'PAYMENT_PURPOSE_REQUIRED'; end if;
    if p.beneficiary_name is null then v_errs := v_errs || 'BENEFICIARY_REQUIRED'; end if;
    if p.payment_method = 'bank_transfer' and (p.bank_account_no is null or p.bank_name is null) then
      v_errs := v_errs || 'BANK_DETAILS_REQUIRED';
    end if;
    if p.payment_type = 'regular' and p.invoice_no is null then v_errs := v_errs || 'INVOICE_REQUIRED'; end if;
    if p.payment_due_date is null then v_errs := v_errs || 'DUE_DATE_REQUIRED'; end if;
  end if;
  if r.total_amount <= 0 then v_errs := v_errs || 'AMOUNT_REQUIRED'; end if;
  v_missing := app.missing_documents(p_request, 'submission');
  if array_length(v_missing, 1) > 0 then v_errs := v_errs || ('DOCUMENTS_MISSING:' || array_to_string(v_missing, ',')); end if;
  return v_errs;
end $$;

create or replace function public.submission_check(p_request uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r record; v_route text;
begin
  if not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  select * into r from public.requests where id = p_request;
  begin
    v_route := public.preview_route(r.request_type, r.classification, r.total_amount);
  exception when others then v_route := null; end;
  return jsonb_build_object('errors', to_jsonb(app.validate_for_submit(p_request)), 'route', v_route, 'amount', r.total_amount);
end $$;
