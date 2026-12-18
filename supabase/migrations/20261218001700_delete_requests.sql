-- Deleting requests (Tom, 2026-12-18):
--   * a requester may delete their own draft (never submitted);
--   * a Super Admin may delete any request, with everything attached to it.
-- The audit log is kept: one 'request.deleted' entry records what was removed, by whom and why.

-- History tables stay append-only, except while delete_request() purges the one request it is deleting.
create or replace function app.forbid_mutation() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and tg_table_name <> 'audit_logs'
     and current_setting('app.purge_request', true) is not null
     and current_setting('app.purge_request', true) = old.request_id::text then
    return old;
  end if;
  raise exception using errcode = 'P0001', message = 'FPI:IMMUTABLE_RECORD', detail = tg_table_name;
end $$;

create or replace function app.guard_document_versions() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.purge_request', true) is not null
       and current_setting('app.purge_request', true) = old.request_id::text then
      return old;
    end if;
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

create or replace function app.is_super_admin(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                 join public.profiles p on p.id = ur.user_id and p.is_active
                 where ur.user_id = p_user and ur.is_active and r.code = 'super_admin')
$$;

create or replace function public.delete_request(p_request uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_super boolean;
begin
  perform app.begin_correlation();
  select * into r from public.requests where id = p_request for update;
  if not found then perform app.err('NOT_FOUND'); end if;
  v_super := app.is_super_admin(v_uid);
  if not v_super then
    if r.requester_id <> v_uid or not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
    if r.status <> 'draft' then perform app.err('ONLY_DRAFTS_CAN_BE_DELETED'); end if;
  elsif r.status <> 'draft' and coalesce(char_length(btrim(p_reason)), 0) < 3 then
    perform app.err('REASON_REQUIRED');
  end if;

  perform app.audit('request.deleted', 'request', r.id, r.id, r.current_revision, null,
    jsonb_build_object('request_no', r.request_no, 'title', r.title, 'request_type', r.request_type, 'status', r.status,
                       'requester_id', r.requester_id, 'company_id', r.company_id),
    null, jsonb_build_object('reason', nullif(btrim(coalesce(p_reason, '')), ''), 'by_super_admin', v_super));

  perform set_config('app.purge_request', p_request::text, true);
  delete from public.verification_tokens where request_id = p_request;
  delete from public.notifications where request_id = p_request;
  delete from public.email_outbox where request_id = p_request;
  delete from public.comments where request_id = p_request;
  delete from public.post_reviews where request_id = p_request;
  delete from public.payment_records where request_id = p_request;
  delete from public.return_actions where request_id = p_request;
  delete from public.approval_actions where request_id = p_request;
  delete from public.approval_tasks where request_id = p_request;
  delete from public.supplier_quotation_items where quotation_id in (select id from public.supplier_quotations where request_id = p_request);
  delete from public.supplier_quotations where request_id = p_request;
  delete from public.purchase_request_items where request_id = p_request;
  delete from public.payment_request_items where request_id = p_request;
  delete from public.document_versions where request_id = p_request;
  delete from public.documents where request_id = p_request;
  delete from public.request_relationships where from_request_id = p_request or to_request_id = p_request;
  update public.payment_requests set related_purchase_request_id = null where related_purchase_request_id = p_request;
  delete from public.payment_requests where request_id = p_request;
  delete from public.purchase_requests where request_id = p_request;
  delete from public.request_revisions where request_id = p_request;
  update public.requests set duplicated_from = null where duplicated_from = p_request;
  update public.requests set active_instance_id = null where id = p_request;
  delete from public.workflow_instances where request_id = p_request;
  delete from public.requests where id = p_request;
  perform set_config('app.purge_request', '', true);
  return jsonb_build_object('status', 'ok', 'request_no', r.request_no);
end $$;

revoke all on function public.delete_request(uuid, text) from public, anon;
grant execute on function public.delete_request(uuid, text) to authenticated;

-- Super Admin overview of every request (number, title, status only; no amounts or documents) for clean-up.
create or replace function public.admin_list_requests()
returns table (id uuid, request_no text, title text, request_type text, status text, requester text, company text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_super_admin(app.require_user()) then perform app.err('NOT_AUTHORIZED'); end if;
  return query
    select r.id, r.request_no, r.title, r.request_type, r.status, p.full_name, c.name_vi, r.created_at
    from public.requests r left join public.profiles p on p.id = r.requester_id left join public.companies c on c.id = r.company_id
    order by r.created_at desc limit 1000;
end $$;
revoke all on function public.admin_list_requests() from public, anon;
grant execute on function public.admin_list_requests() to authenticated;
