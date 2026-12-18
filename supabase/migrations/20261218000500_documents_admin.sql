-- Document upload lifecycle and administration RPCs

create or replace function app.mime_extension(p_mime text) returns text language sql immutable as $$
  select case p_mime
    when 'application/pdf' then '.pdf' when 'image/jpeg' then '.jpg' when 'image/png' then '.png'
    when 'application/vnd.ms-excel' then '.xls'
    when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then '.xlsx'
    when 'application/msword' then '.doc'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then '.docx'
  end
$$;

create or replace function public.prepare_document_upload(p_request uuid, p_category text, p_document uuid, p_title text,
                                                          p_filename text, p_mime text, p_size bigint, p_sha256 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; ctx record; v_doc public.documents; v_ver int; v_version_id uuid;
        v_path text; v_payment_evidence boolean := false;
begin
  perform app.begin_correlation();
  if not public.check_rate_limit('upload', 60, 300) then perform app.err('RATE_LIMITED'); end if;
  select * into r from public.requests where id = p_request for update;
  if not found or not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  if app.mime_extension(p_mime) is null then perform app.err('FILE_TYPE_NOT_ALLOWED'); end if;
  if p_size is null or p_size <= 0 or p_size > 26214400 then perform app.err('FILE_TOO_LARGE'); end if;
  if p_sha256 !~ '^[0-9a-f]{64}$' then perform app.err('INVALID_CHECKSUM'); end if;
  if not exists (select 1 from public.document_categories where code = p_category) then perform app.err('INVALID_CATEGORY'); end if;

  select * into ctx from app.editable_context(p_request) limit 1;
  -- Payment execution evidence can be added after approval by the person recording the payment
  if p_category = 'bank_transfer_evidence' and r.request_type = 'payment' and r.status in ('approved','in_execution')
     and app.has_permission('payment.record', r.company_id) then
    v_payment_evidence := true;
  end if;

  if p_document is null then
    if not (coalesce(ctx.can_upload, false) or v_payment_evidence) then perform app.err('UPLOAD_NOT_ALLOWED'); end if;
    insert into public.documents(request_id, category, title, created_by)
    values (p_request, p_category, coalesce(nullif(btrim(p_title), ''), left(p_filename, 200)), v_uid) returning * into v_doc;
  else
    select * into v_doc from public.documents where id = p_document and request_id = p_request and not is_removed for update;
    if not found then perform app.err('NOT_FOUND'); end if;
    -- replacing an existing document needs explicit permission; an approver cannot replace original supporting documents
    if not (coalesce(ctx.can_replace, false) or (v_payment_evidence and v_doc.created_by = v_uid)) then
      perform app.err('REPLACE_NOT_ALLOWED');
    end if;
  end if;
  select coalesce(max(version_no), 0) + 1 into v_ver from public.document_versions where document_id = v_doc.id;
  v_version_id := gen_random_uuid();
  v_path := r.company_id::text || '/' || r.id::text || '/' || v_doc.id::text || '/v' || v_ver || '-' || v_version_id::text || app.mime_extension(p_mime);
  insert into public.document_versions(id, document_id, request_id, request_revision, version_no, category, original_filename, storage_path,
                                       mime_type, file_size, sha256, uploaded_by, stage_key, status)
  values (v_version_id, v_doc.id, p_request, r.current_revision, v_ver, v_doc.category, left(p_filename, 255), v_path, p_mime, p_size,
          p_sha256, v_uid, coalesce(ctx.stage_key, case when v_payment_evidence then 'payment_execution' end), 'pending');
  return jsonb_build_object('version_id', v_version_id, 'document_id', v_doc.id, 'storage_path', v_path, 'version_no', v_ver);
end $$;

-- Called by the server (service role) after it re-hashed the stored object and sniffed its real type
create or replace function public.finalize_document_upload(p_version uuid, p_actor uuid, p_sha256 text, p_size bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.document_versions;
begin
  select * into v from public.document_versions where id = p_version for update;
  if not found or v.status <> 'pending' or v.uploaded_by <> p_actor then perform app.err('NOT_FOUND'); end if;
  if v.sha256 <> p_sha256 or v.file_size <> p_size then
    update public.document_versions set status = 'rejected' where id = p_version;
    perform app.err('CHECKSUM_MISMATCH');
  end if;
  update public.document_versions set status = 'superseded' where document_id = v.document_id and status = 'active';
  update public.document_versions set status = 'active' where id = p_version;
  update public.documents set current_version_no = v.version_no where id = v.document_id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, request_id, request_revision, stage_key, new_values)
  values (p_actor, case when v.version_no > 1 then 'document.replaced' else 'document.uploaded' end, 'document_version', v.id,
          v.request_id, v.request_revision, v.stage_key,
          jsonb_build_object('filename', v.original_filename, 'sha256', v.sha256, 'size', v.file_size, 'version', v.version_no));
end $$;

create or replace function public.reject_document_upload(p_version uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.document_versions set status = 'rejected' where id = p_version and status = 'pending';
  insert into public.audit_logs(action, entity_type, entity_id, metadata)
  values ('document.upload_rejected', 'document_version', p_version, jsonb_build_object('reason', p_reason));
end $$;

create or replace function public.remove_document(p_document uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); d public.documents; ctx record;
begin
  perform app.begin_correlation();
  select * into d from public.documents where id = p_document for update;
  if not found or not app.can_view_request(d.request_id) then perform app.err('NOT_FOUND'); end if;
  select * into ctx from app.editable_context(d.request_id) limit 1;
  if not coalesce(ctx.can_replace, false) then perform app.err('NOT_AUTHORIZED'); end if;
  if exists (select 1 from public.document_versions where document_id = p_document and is_locked) then perform app.err('DOCUMENT_LOCKED'); end if;
  update public.documents set is_removed = true where id = p_document;
end $$;

-- ---------------------------------------------------------------------------
-- Administration (administrative permissions never grant approval rights by themselves)
-- ---------------------------------------------------------------------------
create or replace function public.has_perm(p_perm text, p_company uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_perm, p_company)
$$;

create or replace function app.require_perm(p_perm text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid := app.require_user();
begin
  if not app.has_permission(p_perm) then perform app.err('NOT_AUTHORIZED'); end if;
  perform app.begin_correlation();
  return v;
end $$;

create or replace function public.admin_create_profile(p_user uuid, p_email text, p_full_name text, p_employee_code text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_perm('admin.users');
  if not exists (select 1 from auth.users where id = p_user) then perform app.err('NOT_FOUND'); end if;
  insert into public.profiles(id, email, full_name, employee_code) values (p_user, lower(btrim(p_email)), btrim(p_full_name), nullif(btrim(p_employee_code),''));
  insert into public.user_preferences(user_id) values (p_user) on conflict do nothing;
end $$;

create or replace function public.admin_update_profile(p_user uuid, p_full_name text, p_phone text, p_employee_code text, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_perm('admin.users');
begin
  if p_user = v_uid and p_active = false then perform app.err('CANNOT_DISABLE_SELF'); end if;
  update public.profiles set full_name = btrim(p_full_name), phone = nullif(btrim(p_phone),''),
    employee_code = nullif(btrim(p_employee_code),''), is_active = p_active where id = p_user;
  if not found then perform app.err('NOT_FOUND'); end if;
end $$;

create or replace function public.admin_set_membership(p_user uuid, p_company uuid, p_department uuid, p_position uuid, p_primary boolean, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform app.require_perm('admin.users');
  select id into v_id from public.company_memberships where user_id = p_user and company_id = p_company
    and coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_department, '00000000-0000-0000-0000-000000000000'::uuid);
  if v_id is null then
    insert into public.company_memberships(user_id, company_id, department_id, position_id, is_primary, is_active)
    values (p_user, p_company, p_department, p_position, coalesce(p_primary, false), coalesce(p_active, true)) returning id into v_id;
  else
    update public.company_memberships set position_id = p_position, is_primary = coalesce(p_primary, false), is_active = coalesce(p_active, true)
      where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.admin_grant_role(p_user uuid, p_role_code text, p_company uuid, p_department uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_perm('admin.users'); v_role public.roles; v_id uuid;
begin
  if p_user = v_uid then perform app.err('CANNOT_CHANGE_OWN_ROLES'); end if;
  select * into v_role from public.roles where code = p_role_code;
  if not found then perform app.err('NOT_FOUND'); end if;
  if v_role.is_administrative and not app.has_permission('admin.roles_admin') then perform app.err('NOT_AUTHORIZED'); end if;
  insert into public.user_roles(user_id, role_id, company_id, department_id, granted_by)
  values (p_user, v_role.id, p_company, p_department, v_uid)
  on conflict (user_id, role_id, coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid),
               coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set is_active = true, granted_by = v_uid, granted_at = now()
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_revoke_role(p_user_role uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_perm('admin.users'); ur public.user_roles;
begin
  select * into ur from public.user_roles where id = p_user_role;
  if not found then perform app.err('NOT_FOUND'); end if;
  if ur.user_id = v_uid then perform app.err('CANNOT_CHANGE_OWN_ROLES'); end if;
  if (select is_administrative from public.roles where id = ur.role_id) and not app.has_permission('admin.roles_admin') then
    perform app.err('NOT_AUTHORIZED');
  end if;
  update public.user_roles set is_active = false where id = p_user_role;
end $$;

create or replace function public.admin_update_approval_rule(p_rule uuid, p_classifications text[], p_min numeric, p_max numeric, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_perm('admin.workflow');
begin
  update public.approval_rules set classifications = p_classifications, min_amount = p_min, max_amount = p_max, is_active = p_active,
    updated_at = now(), updated_by = v_uid where id = p_rule;
  if not found then perform app.err('NOT_FOUND'); end if;
end $$;

-- Create a draft copy of the active version of a template
create or replace function public.admin_clone_workflow_version(p_template uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_perm('admin.workflow'); src public.workflow_versions; v_new uuid; s record; v_map jsonb := '{}'::jsonb; v_sid uuid;
begin
  if exists (select 1 from public.workflow_versions where template_id = p_template and status = 'draft') then
    perform app.err('DRAFT_VERSION_EXISTS');
  end if;
  select * into src from public.workflow_versions where template_id = p_template and status = 'active';
  if not found then perform app.err('NOT_FOUND'); end if;
  insert into public.workflow_versions(template_id, version_no, status, post_review_enabled, post_review_role_id, notes, created_by)
  values (p_template, (select max(version_no) + 1 from public.workflow_versions where template_id = p_template), 'draft',
          src.post_review_enabled, src.post_review_role_id, 'Cloned from v' || src.version_no, v_uid) returning id into v_new;
  for s in select * from public.workflow_stages where version_id = src.id order by seq loop
    insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, is_enabled, assignment_type, assignee_role_id,
      assignee_user_id, assignment_company, allowed_actions, sla_hours, notify_on_assign, completion_rule)
    values (v_new, s.stage_key, s.seq, s.name_vi, s.name_en, s.stage_kind, s.is_enabled, s.assignment_type, s.assignee_role_id,
      s.assignee_user_id, s.assignment_company, s.allowed_actions, s.sla_hours, s.notify_on_assign, s.completion_rule) returning id into v_sid;
    v_map := v_map || jsonb_build_object(s.id::text, v_sid);
    insert into public.workflow_stage_permissions(stage_id, party, permission)
      select v_sid, party, permission from public.workflow_stage_permissions where stage_id = s.id;
    insert into public.workflow_field_permissions(stage_id, party, field_key)
      select v_sid, party, field_key from public.workflow_field_permissions where stage_id = s.id;
  end loop;
  insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default)
  select v_new, (v_map->>t.from_stage_id::text)::uuid, t.action, (v_map->>t.to_stage_id::text)::uuid, t.is_default
  from public.workflow_transitions t where t.version_id = src.id;
  return v_new;
end $$;

create or replace function public.admin_update_stage(p_stage uuid, p_name_vi text, p_name_en text, p_enabled boolean, p_sla_hours int,
                                                     p_role_code text, p_assignment_company text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_role uuid; st public.workflow_stages;
begin
  perform app.require_perm('admin.workflow');
  select * into st from public.workflow_stages where id = p_stage;
  if not found then perform app.err('NOT_FOUND'); end if;
  if st.stage_kind = 'submission' and p_enabled = false then perform app.err('INVALID_ACTION'); end if;
  if st.assignment_type = 'role' then
    select id into v_role from public.roles where code = p_role_code and not is_administrative;
    if v_role is null then perform app.err('INVALID_ROLE'); end if;
  end if;
  update public.workflow_stages set name_vi = p_name_vi, name_en = p_name_en, is_enabled = p_enabled, sla_hours = p_sla_hours,
    assignee_role_id = case when st.assignment_type = 'role' then v_role else assignee_role_id end,
    assignment_company = coalesce(p_assignment_company, assignment_company)
  where id = p_stage;
end $$;

create or replace function public.admin_publish_workflow_version(p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_perm('admin.workflow'); v public.workflow_versions;
begin
  select * into v from public.workflow_versions where id = p_version for update;
  if not found or v.status <> 'draft' then perform app.err('INVALID_STATE'); end if;
  if not exists (select 1 from public.workflow_stages where version_id = p_version and seq > 0 and is_enabled) then
    perform app.err('WORKFLOW_HAS_NO_STAGES');
  end if;
  update public.workflow_versions set status = 'retired' where template_id = v.template_id and status = 'active';
  update public.workflow_versions set status = 'active', published_at = now(), published_by = v_uid where id = p_version;
  -- existing requests keep their assigned workflow version (instances reference the version id)
end $$;

create or replace function public.admin_discard_workflow_draft(p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_perm('admin.workflow');
  if not exists (select 1 from public.workflow_versions where id = p_version and status = 'draft') then perform app.err('INVALID_STATE'); end if;
  delete from public.workflow_transitions where version_id = p_version;
  delete from public.workflow_field_permissions where stage_id in (select id from public.workflow_stages where version_id = p_version);
  delete from public.workflow_stage_permissions where stage_id in (select id from public.workflow_stages where version_id = p_version);
  delete from public.workflow_stages where version_id = p_version;
  delete from public.workflow_versions where id = p_version;
end $$;

create or replace function public.admin_set_company_policy(p_company uuid, p_quotation_exception_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_perm('admin.settings');
  update public.companies set quotation_exception_enabled = p_quotation_exception_enabled where id = p_company;
end $$;

create or replace function public.admin_set_system_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_perm('admin.settings');
begin
  if not exists (select 1 from public.system_settings where key = p_key) then perform app.err('NOT_FOUND'); end if;
  update public.system_settings set value = p_value, updated_by = v_uid, updated_at = now() where key = p_key;
end $$;

create or replace function public.upsert_supplier(p_company uuid, p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); v_id uuid := p_id;
begin
  perform app.begin_correlation();
  if not (app.has_permission('supplier.manage', p_company) or app.has_permission('request.create', p_company)) then
    perform app.err('NOT_AUTHORIZED');
  end if;
  if coalesce(char_length(btrim(p_data->>'name')), 0) < 2 then perform app.err('SUPPLIER_NAME_REQUIRED'); end if;
  if v_id is null then
    insert into public.suppliers(company_id, code, name, created_by)
    values (p_company, coalesce(nullif(upper(btrim(p_data->>'code')),''), 'SUP-' || upper(substr(md5(random()::text), 1, 6))), btrim(p_data->>'name'), v_uid)
    returning id into v_id;
  elsif not app.has_permission('supplier.manage', p_company) then
    perform app.err('NOT_AUTHORIZED');
  end if;
  update public.suppliers set name = btrim(p_data->>'name'), tax_code = nullif(btrim(p_data->>'tax_code'),''),
    contact_name = nullif(btrim(p_data->>'contact_name'),''), phone = nullif(btrim(p_data->>'phone'),''),
    email = nullif(btrim(p_data->>'email'),''), address = nullif(btrim(p_data->>'address'),''),
    bank_account_no = nullif(btrim(p_data->>'bank_account_no'),''), bank_name = nullif(btrim(p_data->>'bank_name'),''),
    is_active = coalesce((p_data->>'is_active')::boolean, true)
  where id = v_id and company_id = p_company;
  if not found then perform app.err('NOT_FOUND'); end if;
  return v_id;
end $$;
