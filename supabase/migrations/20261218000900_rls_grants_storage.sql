-- Row Level Security, privileges and private storage. Deny by default:
--   * RLS enabled on every table; anon gets nothing.
--   * authenticated may only SELECT rows that policies allow; all writes go through SECURITY DEFINER RPCs that
--     enforce workflow, stage, field and document permissions.

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('alter table public.%I force row level security', t.tablename);
    execute format('revoke all on public.%I from anon, authenticated, public', t.tablename);
    execute format('grant select on public.%I to authenticated', t.tablename);
    execute format('grant all on public.%I to service_role', t.tablename);
  end loop;
end $$;
-- force RLS must not apply to the table owner used by SECURITY DEFINER functions
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I no force row level security', t.tablename);
  end loop;
end $$;

-- Audit logs: nobody (including service_role through the API) may modify them
revoke insert, update, delete, truncate on public.audit_logs from service_role;
revoke update, delete, truncate on public.approval_actions, public.return_actions, public.request_revisions from service_role;

-- Reference / configuration data readable by any signed-in user
do $$
declare t text;
begin
  foreach t in array array['companies','departments','positions','roles','permissions','role_permissions','document_categories',
    'workflow_templates','workflow_versions','workflow_stages','workflow_transitions','workflow_stage_permissions',
    'workflow_field_permissions','workflow_document_requirements','approval_rules','system_settings','profiles']
  loop
    execute format('create policy %1$s_read on public.%1$I for select to authenticated using (true)', t);
  end loop;
end $$;

create policy memberships_read on public.company_memberships for select to authenticated
  using (user_id = auth.uid() or app.has_permission('admin.users') or app.has_permission('audit.view'));
create policy user_roles_read on public.user_roles for select to authenticated
  using (user_id = auth.uid() or app.has_permission('admin.users') or app.has_permission('audit.view'));

create policy prefs_own on public.user_preferences for select to authenticated using (user_id = auth.uid());
create policy saved_filters_own_read on public.saved_filters for select to authenticated using (user_id = auth.uid());
create policy saved_filters_own_insert on public.saved_filters for insert to authenticated with check (user_id = auth.uid());
create policy saved_filters_own_delete on public.saved_filters for delete to authenticated using (user_id = auth.uid());
grant insert, delete on public.saved_filters to authenticated;

create policy notifications_own on public.notifications for select to authenticated using (user_id = auth.uid());

create policy suppliers_read on public.suppliers for select to authenticated
  using (app.is_member(auth.uid(), company_id) or app.has_permission('request.view_all'));

-- Request-scoped data
create policy requests_read on public.requests for select to authenticated using (app.can_view_request(id));
do $$
declare t text;
begin
  foreach t in array array['request_revisions','purchase_requests','purchase_request_items','payment_requests','payment_request_items',
    'supplier_quotations','workflow_instances','approval_tasks','approval_actions','return_actions','post_reviews','payment_records',
    'documents','document_versions','comments','verification_tokens']
  loop
    execute format('create policy %1$s_read on public.%1$I for select to authenticated using (app.can_view_request(request_id))', t);
  end loop;
end $$;
create policy quotation_items_read on public.supplier_quotation_items for select to authenticated
  using (exists (select 1 from public.supplier_quotations q where q.id = quotation_id and app.can_view_request(q.request_id)));
create policy relationships_read on public.request_relationships for select to authenticated
  using (app.can_view_request(from_request_id) and app.can_view_request(to_request_id));

create policy audit_read on public.audit_logs for select to authenticated using (app.has_permission('audit.view'));
create policy outbox_read on public.email_outbox for select to authenticated using (app.has_permission('admin.settings'));
-- rate_limits, request_counters: no policies -> no access

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------
revoke all on all functions in schema app from public, anon, authenticated;
grant execute on function app.can_view_request(uuid), app.can_view_request_as(uuid, uuid), app.has_permission(text, uuid, uuid),
  app.has_permission_for(uuid, text, uuid, uuid), app.is_member(uuid, uuid, uuid), app.user_has_role(uuid, uuid, uuid), app.uid()
  to authenticated;

revoke all on all functions in schema public from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'create_request(text,uuid,uuid,text,text)', 'save_purchase_request(uuid,integer,jsonb)', 'save_quotation(uuid,integer,jsonb)',
    'delete_quotation(uuid,integer,uuid)', 'confirm_supplier_selection(uuid,integer,uuid,text)', 'set_quotation_exception(uuid,integer,boolean,text)',
    'save_payment_request(uuid,integer,jsonb)', 'submit_request(uuid,integer,text)', 'act_on_task(uuid,text,integer,text,text,uuid)',
    'record_purchase_execution(uuid,text,text)', 'record_payment(uuid,numeric,date,text,text,uuid,text)', 'confirm_payment(uuid)',
    'void_payment_record(uuid,text)', 'complete_post_review(uuid,text,text)', 'add_comment(uuid,text,uuid[])', 'duplicate_request(uuid)',
    'mark_notifications_read(uuid[])', 'set_my_preferences(text,boolean,boolean)', 'my_permissions()', 'my_inbox()', 'my_edit_context(uuid)',
    'preview_route(text,text,numeric)', 'submission_check(uuid)', 'purchase_payment_summary(uuid,uuid)', 'request_flags(uuid)',
    'document_checklist(uuid)', 'check_rate_limit(text,integer,integer)', 'prepare_document_upload(uuid,text,uuid,text,text,text,bigint,text)',
    'remove_document(uuid)', 'has_perm(text,uuid)', 'admin_create_profile(uuid,text,text,text)', 'admin_update_profile(uuid,text,text,text,boolean)',
    'admin_set_membership(uuid,uuid,uuid,uuid,boolean,boolean)', 'admin_grant_role(uuid,text,uuid,uuid)', 'admin_revoke_role(uuid)',
    'admin_update_approval_rule(uuid,text[],numeric,numeric,boolean)', 'admin_clone_workflow_version(uuid)',
    'admin_update_stage(uuid,text,text,boolean,integer,text,text)', 'admin_publish_workflow_version(uuid)', 'admin_discard_workflow_draft(uuid)',
    'admin_set_company_policy(uuid,boolean)', 'admin_upsert_department(uuid,uuid,text,text,text,boolean)', 'admin_update_company(uuid,text,text,text,text,text)', 'admin_upsert_position(uuid,uuid,text,text,text)', 'admin_set_system_setting(text,jsonb)', 'upsert_supplier(uuid,uuid,jsonb)']
  loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
grant execute on function public.verify_document(text) to anon, authenticated;
-- server-side workers only
grant execute on function public.claim_email_batch(integer), public.complete_email(uuid,boolean,text,text,text,boolean),
  public.enqueue_overdue_notifications(), public.finalize_document_upload(uuid,uuid,text,bigint),
  public.reject_document_upload(uuid,text) to service_role;

alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Private storage bucket. Objects are written only through server-issued signed upload URLs
-- (after prepare_document_upload authorised the upload). No UPDATE/DELETE policies exist, so objects are never
-- overwritten or deleted through the API by users.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('request-documents', 'request-documents', false, 26214400, array[
  'application/pdf','image/jpeg','image/png','application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy request_documents_read on storage.objects for select to authenticated
  using (bucket_id = 'request-documents'
         and exists (select 1 from public.document_versions dv where dv.storage_path = name and dv.status in ('active','superseded')
                     and app.can_view_request(dv.request_id)));
