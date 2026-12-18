-- Security helpers, audit, notifications, numbering and routing
-- Every function is SECURITY DEFINER with an empty search_path and fully-qualified names.

create or replace function app.err(code text, detail text default null) returns void
language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = 'FPI:' || code, detail = coalesce(detail, '');
end $$;

create or replace function app.uid() returns uuid language sql stable as $$ select auth.uid() $$;

create or replace function app.require_user() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := auth.uid();
begin
  if v is null then perform app.err('NOT_AUTHENTICATED'); end if;
  if not exists (select 1 from public.profiles p where p.id = v and p.is_active) then
    perform app.err('ACCOUNT_DISABLED');
  end if;
  return v;
end $$;

create or replace function app.begin_correlation() returns uuid
language plpgsql as $$
declare v uuid;
begin
  v := nullif(current_setting('app.correlation_id', true), '')::uuid;
  if v is null then
    v := gen_random_uuid();
    perform set_config('app.correlation_id', v::text, true);
  end if;
  return v;
exception when invalid_text_representation then
  v := gen_random_uuid();
  perform set_config('app.correlation_id', v::text, true);
  return v;
end $$;

create or replace function app.setting_numeric(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.value #>> '{}')::numeric from public.system_settings s where s.key = p_key), p_default)
$$;

create or replace function app.setting_bool(p_key text, p_default boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.value #>> '{}')::boolean from public.system_settings s where s.key = p_key), p_default)
$$;

-- Does the current user hold `p_perm` for a company (and optionally department)?
-- A grant with company_id null applies to every company; a grant with department_id applies only to that department.
create or replace function app.has_permission_for(p_user uuid, p_perm text, p_company uuid default null, p_department uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_id = ur.role_id
    join public.permissions pm on pm.id = rp.permission_id
    join public.profiles pr on pr.id = ur.user_id and pr.is_active
    where ur.user_id = p_user and ur.is_active and pm.code = p_perm
      and (p_company is null or ur.company_id is null or ur.company_id = p_company)
      and (ur.department_id is null or p_department is null or ur.department_id = p_department)
  )
$$;

create or replace function app.has_permission(p_perm text, p_company uuid default null, p_department uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission_for(auth.uid(), p_perm, p_company, p_department)
$$;

create or replace function app.user_has_role(p_user uuid, p_role uuid, p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_roles ur
    join public.profiles pr on pr.id = ur.user_id and pr.is_active
    where ur.user_id = p_user and ur.role_id = p_role and ur.is_active
      and (p_company is null or ur.company_id is null or ur.company_id = p_company)
  )
$$;

create or replace function app.is_member(p_user uuid, p_company uuid, p_department uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_memberships m
    where m.user_id = p_user and m.company_id = p_company and m.is_active
      and (p_department is null or m.department_id is null or m.department_id = p_department)
  )
$$;

-- Can the current user act on this approval task right now?
create or replace function app.can_act_on_task(p_task uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare t record; v_uid uuid := auth.uid(); v_requester uuid;
begin
  if v_uid is null then return false; end if;
  select at.*, r.requester_id into t
  from public.approval_tasks at join public.requests r on r.id = at.request_id
  where at.id = p_task;
  if not found or t.status <> 'pending' then return false; end if;
  if not exists (select 1 from public.profiles where id = v_uid and is_active) then return false; end if;
  -- maker-checker: a requester never approves their own request
  if t.requester_id = v_uid and not app.setting_bool('allow_self_approval', false) then return false; end if;
  if t.assignee_user_id is not null then return t.assignee_user_id = v_uid; end if;
  return app.user_has_role(v_uid, t.assignee_role_id, t.assignee_company_id);
end $$;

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
  return false;
end $$;

create or replace function app.can_view_request(p_request uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.can_view_request_as(auth.uid(), p_request)
$$;

-- Users who may participate in discussion (comment) on a request
create or replace function app.can_comment(p_request uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare r record; v_uid uuid := auth.uid();
begin
  if not app.can_view_request(p_request) then return false; end if;
  select company_id, department_id, requester_id into r from public.requests where id = p_request;
  if r.requester_id = v_uid then return true; end if;
  if exists (select 1 from public.approval_tasks t where t.request_id = p_request and
             (t.completed_by = v_uid or app.can_act_on_task(t.id))) then return true; end if;
  return app.has_permission('request.comment', r.company_id, r.department_id);
end $$;

-- ---------------------------------------------------------------------------
-- Audit
-- ---------------------------------------------------------------------------
create or replace function app.audit(
  p_action text, p_entity_type text, p_entity_id uuid, p_request_id uuid default null,
  p_revision int default null, p_stage_key text default null,
  p_old jsonb default null, p_new jsonb default null, p_meta jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, request_id, request_revision, stage_key,
                                old_values, new_values, correlation_id, metadata)
  values (auth.uid(), p_action, p_entity_type, p_entity_id, p_request_id, p_revision, p_stage_key,
          p_old, p_new, nullif(current_setting('app.correlation_id', true), '')::uuid, coalesce(p_meta, '{}'::jsonb));
end $$;

-- Generic row-change audit trigger
create or replace function app.audit_row_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_old jsonb; v_new jsonb; v_id uuid; v_req uuid; v_rev int;
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_old = v_new then return new; end if;
  v_id := coalesce((v_new->>'id'), (v_old->>'id'), (v_new->>'request_id'), (v_old->>'request_id'))::uuid;
  v_req := coalesce(v_new->>'request_id', v_old->>'request_id')::uuid;
  if tg_table_name = 'requests' then v_req := v_id; end if;
  if v_req is not null then
    select current_revision into v_rev from public.requests where id = v_req;
  end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, request_id, request_revision, old_values, new_values, correlation_id)
  values (auth.uid(), lower(tg_op), tg_table_name, v_id, v_req, v_rev, v_old, v_new,
          nullif(current_setting('app.correlation_id', true), '')::uuid);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['requests','purchase_requests','purchase_request_items','supplier_quotations','supplier_quotation_items',
    'payment_requests','payment_request_items','user_roles','role_permissions','company_memberships','approval_rules',
    'workflow_versions','workflow_stages','workflow_transitions','workflow_field_permissions','workflow_stage_permissions',
    'workflow_document_requirements','document_versions','documents','payment_records','profiles','companies','departments',
    'system_settings','suppliers','post_reviews']
  loop
    execute format('create trigger trg_audit_%1$s after insert or update or delete on public.%1$I for each row execute function app.audit_row_change()', t);
  end loop;
end $$;

-- Append-only tables
create or replace function app.forbid_mutation() returns trigger language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = 'FPI:IMMUTABLE_RECORD', detail = tg_table_name;
end $$;

do $$
declare t text;
begin
  foreach t in array array['audit_logs','approval_actions','return_actions','request_revisions']
  loop
    execute format('create trigger trg_immutable_%1$s before update or delete on public.%1$I for each row execute function app.forbid_mutation()', t);
    execute format('create trigger trg_immutable_trunc_%1$s before truncate on public.%1$I for each statement execute function app.forbid_mutation()', t);
  end loop;
end $$;

-- Locked documents: never modified or deleted (only a status move to 'superseded' is allowed)
create or replace function app.guard_document_versions() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.is_locked or old.status = 'active' then
      raise exception using errcode = 'P0001', message = 'FPI:DOCUMENT_LOCKED';
    end if;
    return old;
  end if;
  if old.is_locked then
    if (to_jsonb(new) - 'status' - 'is_locked') <> (to_jsonb(old) - 'status' - 'is_locked')
       or new.is_locked = false
       or (new.status <> old.status and new.status <> 'superseded') then
      raise exception using errcode = 'P0001', message = 'FPI:DOCUMENT_LOCKED';
    end if;
  else
    if new.storage_path <> old.storage_path or new.sha256 <> old.sha256 or new.file_size <> old.file_size
       or new.document_id <> old.document_id or new.request_id <> old.request_id then
      raise exception using errcode = 'P0001', message = 'FPI:DOCUMENT_IMMUTABLE_FIELDS';
    end if;
  end if;
  return new;
end $$;
create trigger trg_guard_document_versions before update or delete on public.document_versions
  for each row execute function app.guard_document_versions();

-- Published workflow versions are immutable
create or replace function app.guard_workflow_config() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_version uuid; v_status text;
begin
  if tg_table_name = 'workflow_stages' or tg_table_name = 'workflow_transitions' then
    v_version := coalesce(new.version_id, old.version_id);
  else
    select s.version_id into v_version from public.workflow_stages s where s.id = coalesce(new.stage_id, old.stage_id);
  end if;
  select status into v_status from public.workflow_versions where id = v_version;
  if v_status is distinct from 'draft' then
    raise exception using errcode = 'P0001', message = 'FPI:WORKFLOW_VERSION_PUBLISHED';
  end if;
  return coalesce(new, old);
end $$;
create trigger trg_guard_wf_stages before insert or update or delete on public.workflow_stages for each row execute function app.guard_workflow_config();
create trigger trg_guard_wf_transitions before insert or update or delete on public.workflow_transitions for each row execute function app.guard_workflow_config();
create trigger trg_guard_wf_stage_perms before insert or update or delete on public.workflow_stage_permissions for each row execute function app.guard_workflow_config();
create trigger trg_guard_wf_field_perms before insert or update or delete on public.workflow_field_permissions for each row execute function app.guard_workflow_config();

-- Approval-sensitive fields: an approver (assignee party) can never be granted these
create or replace function app.sensitive_fields() returns text[] language sql immutable as $$
  select array['classification','items','quotations','quotation_exception','related_purchase_request_id','payment_type',
               'beneficiary_name','bank_account_no','bank_name','supplier_id','invoice_no','company_id','department_id']
$$;

create or replace function app.guard_field_permission() returns trigger language plpgsql as $$
begin
  if new.party = 'assignee' and new.field_key = any(app.sensitive_fields()) then
    raise exception using errcode = 'P0001', message = 'FPI:SENSITIVE_FIELD_NOT_DELEGABLE', detail = new.field_key;
  end if;
  return new;
end $$;
create trigger trg_guard_field_permission before insert or update on public.workflow_field_permissions
  for each row execute function app.guard_field_permission();

-- ---------------------------------------------------------------------------
-- Notifications (in-app + email outbox). Inserted inside the same transaction as the workflow change.
-- ---------------------------------------------------------------------------
create or replace function app.request_email_payload(p_request uuid, p_event text, p_stage uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'request_id', r.id, 'request_no', r.request_no, 'title', r.title, 'request_type', r.request_type,
    'company_vi', c.name_vi, 'company_en', c.name_en,
    'requester', p.full_name,
    'amount', case when app.setting_bool('email_include_amount', true) then r.total_amount else null end,
    'stage_vi', s.name_vi, 'stage_en', s.name_en,
    'event', p_event, 'path', '/requests/' || r.id::text)
  from public.requests r
  join public.companies c on c.id = r.company_id
  join public.profiles p on p.id = r.requester_id
  left join public.workflow_stages s on s.id = p_stage
  where r.id = p_request
$$;

create or replace function app.notify(p_user uuid, p_request uuid, p_event text, p_key text, p_stage uuid default null, p_extra jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_payload jsonb; v_pref record; v_prof record;
begin
  select id, email, is_active, is_demo into v_prof from public.profiles where id = p_user;
  if not found or not v_prof.is_active then return; end if;
  v_payload := app.request_email_payload(p_request, p_event, p_stage) || coalesce(p_extra, '{}'::jsonb)
               || jsonb_build_object('is_demo_recipient', v_prof.is_demo);
  insert into public.notifications(user_id, request_id, event_type, params)
  values (p_user, p_request, p_event, v_payload - 'amount' - 'is_demo_recipient');
  select coalesce(up.locale, 'vi') as locale, coalesce(up.email_notifications, true) as email_on
    into v_pref from (select 1) x left join public.user_preferences up on up.user_id = p_user;
  if v_pref.email_on then
    insert into public.email_outbox(recipient_user_id, recipient_email, locale, event_type, request_id, payload, idempotency_key)
    values (p_user, v_prof.email, v_pref.locale, p_event, p_request, v_payload, p_key || ':' || p_user::text)
    on conflict (idempotency_key) do nothing;
  end if;
end $$;

-- Notify every active holder of a role in a company scope
create or replace function app.notify_role(p_role uuid, p_company uuid, p_request uuid, p_event text, p_key text, p_stage uuid default null, p_exclude uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  for u in
    select distinct ur.user_id from public.user_roles ur join public.profiles p on p.id = ur.user_id and p.is_active
    where ur.role_id = p_role and ur.is_active and (ur.company_id is null or ur.company_id = p_company)
      and (p_exclude is null or ur.user_id <> p_exclude)
  loop
    perform app.notify(u, p_request, p_event, p_key, p_stage);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Numbering: ĐNMH_YY/MM/DD_No and ĐNTT_YY/MM/DD_No (sequence per type per day, zero padded to 2+ digits)
-- ---------------------------------------------------------------------------
create or replace function app.next_request_no(p_type text, p_date date)
returns text language plpgsql security definer set search_path = '' as $$
declare v_no int; v_prefix text;
begin
  insert into public.request_counters(request_type, counter_date, last_no) values (p_type, p_date, 1)
  on conflict (request_type, counter_date) do update set last_no = public.request_counters.last_no + 1
  returning last_no into v_no;
  v_prefix := case p_type when 'purchase' then 'ĐNMH' else 'ĐNTT' end;
  return v_prefix || '_' || to_char(p_date, 'YY/MM/DD') || '_' || lpad(v_no::text, 2, '0');
end $$;

-- ---------------------------------------------------------------------------
-- Routing: database-driven rules, evaluated by priority. Returns workflow_template id.
-- ---------------------------------------------------------------------------
create or replace function app.resolve_route(p_type text, p_classification text, p_amount numeric)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid;
begin
  select ar.template_id into v from public.approval_rules ar
  where ar.request_type = p_type and ar.is_active
    and (ar.classifications is null or p_classification = any(ar.classifications))
    and (ar.min_amount is null or p_amount >= ar.min_amount)
    and (ar.max_amount is null or p_amount < ar.max_amount)
  order by ar.priority asc limit 1;
  if v is null then perform app.err('NO_ROUTE_MATCH', p_type || '/' || p_classification || '/' || p_amount::text); end if;
  return v;
end $$;

-- Public, read-only route preview (same server-side rules; the client never decides)
create or replace function public.preview_route(p_type text, p_classification text, p_amount numeric)
returns text language sql stable security definer set search_path = '' as $$
  select wt.route_code from public.workflow_templates wt where wt.id = app.resolve_route(p_type, p_classification, p_amount)
$$;

-- ---------------------------------------------------------------------------
-- Rate limiting (fixed window, per user + bucket). Returns false when exceeded.
-- ---------------------------------------------------------------------------
create or replace function public.check_rate_limit(p_bucket text, p_max int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_start timestamptz; v_hits int; v_key text;
begin
  v_key := coalesce(auth.uid()::text, 'anon') || ':' || left(p_bucket, 60);
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into public.rate_limits(bucket, window_start, hits) values (v_key, v_start, 1)
  on conflict (bucket, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into v_hits;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  return v_hits <= p_max;
end $$;
