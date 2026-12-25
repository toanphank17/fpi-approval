-- Tom (2026-12-25):
--  * Payment records: the CFO (chị Trang), Ms Thùy and the FC may view and record/confirm payments themselves
--    (the maker–checker rule stays: the person who records a payment cannot confirm it).
--  * Post-review (hậu kiểm) is used for ĐNMH A: once the factory manager approves, the FC, the CFO, Ms Thùy or the
--    CEO checks that the documents are complete. Any one of them completes the check.

-- 1) Permissions ---------------------------------------------------------------------------------------------
insert into public.role_permissions(role_id, permission_id)
select r.id, p.id from public.roles r cross join public.permissions p
 where (r.code in ('cfo', 'ceo_approver', 'fpi_team') and p.code in ('payment.record', 'payment.confirm', 'request.view_all'))
    or (r.code in ('cfo', 'ceo_approver', 'fpi_director', 'fpi_team') and p.code = 'post_review.perform')
on conflict do nothing;

insert into public.system_settings(key, value, description) values
  ('post_review_roles', '["fpi_team", "cfo", "ceo_approver", "fpi_director"]', 'Roles whose holders may complete a post-review (hậu kiểm)')
on conflict (key) do nothing;

-- Finance roles of FPI (the parent company) act on Đại Phát requests too.
create or replace function app.has_finance_permission(p_perm text, p_company uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_perm, p_company)
      or app.has_permission(p_perm, (select parent_company_id from public.companies where id = p_company))
$$;

create or replace function app.is_post_reviewer(p_company uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('post_review.perform', p_company) and exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
     where ur.user_id = auth.uid() and ur.is_active
       and (ur.company_id is null or ur.company_id = p_company)
       and r.code in (select jsonb_array_elements_text(coalesce(
             (select value from public.system_settings where key = 'post_review_roles'), '["fpi_team"]'::jsonb))))
$$;

-- Post-review opened: in-app notice to every holder of the post-review roles.
create or replace function app.open_post_review(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; wv record; v_company uuid; v_id uuid; v_role uuid;
begin
  select rq.*, wi.id as inst_id, wi.workflow_version_id into r from public.requests rq
    join public.workflow_instances wi on wi.id = rq.active_instance_id where rq.id = p_request;
  select * into wv from public.workflow_versions where id = r.workflow_version_id;
  if not wv.post_review_enabled or wv.post_review_role_id is null then
    update public.requests set status = 'completed', completed_at = now() where id = p_request;
    return;
  end if;
  v_company := coalesce((select parent_company_id from public.companies where id = r.company_id), r.company_id);
  insert into public.post_reviews(request_id, instance_id, reviewer_role_id, reviewer_company_id, due_at)
  values (p_request, r.inst_id, wv.post_review_role_id, v_company, now() + interval '7 days')
  on conflict (instance_id) do nothing returning id into v_id;
  if v_id is not null then
    for v_role in select ro.id from public.roles ro where ro.code in (select jsonb_array_elements_text(coalesce(
                    (select value from public.system_settings where key = 'post_review_roles'), '["fpi_team"]'::jsonb))) loop
      perform app.notify_role(v_role, v_company, p_request, 'post_review_required', 'post_review:' || v_id::text);
    end loop;
  end if;
end $$;

-- 2) ĐNMH A: post-review after the factory manager's approval (new version; published ones are immutable) -------
create or replace function app.tmp_enable_post_review(p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tpl uuid; src public.workflow_versions; v_new uuid; v_sub uuid; v_sid uuid; s public.workflow_stages; v_seq int := 0;
begin
  select id into v_tpl from public.workflow_templates where code = p_code;
  if v_tpl is null then return; end if;
  select * into src from public.workflow_versions where template_id = v_tpl and status = 'active';
  if not found or src.post_review_enabled then return; end if;   -- already applied
  delete from public.workflow_transitions t using public.workflow_versions v where t.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_field_permissions fp using public.workflow_stages st, public.workflow_versions v
    where fp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stage_permissions sp using public.workflow_stages st, public.workflow_versions v
    where sp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stages st using public.workflow_versions v where st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_versions where template_id = v_tpl and status = 'draft';
  insert into public.workflow_versions(template_id, version_no, status, post_review_enabled, post_review_role_id, notes)
  values (v_tpl, (select max(version_no) + 1 from public.workflow_versions where template_id = v_tpl), 'draft',
          true, (select id from public.roles where code = 'fpi_team'), 'DP routes 2026-12-25 (post-review: FC, CFO, Ms Thùy, CEO)')
  returning id into v_new;
  for s in select * from public.workflow_stages where version_id = src.id and is_enabled order by seq loop
    insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, is_enabled, assignment_type, assignee_role_id,
      assignee_user_id, assignment_company, allowed_actions, sla_hours, notify_on_assign, completion_rule, hide_in_print)
    values (v_new, s.stage_key, v_seq, s.name_vi, s.name_en, s.stage_kind, true, s.assignment_type, s.assignee_role_id,
      s.assignee_user_id, s.assignment_company, s.allowed_actions, s.sla_hours, s.notify_on_assign, s.completion_rule, s.hide_in_print)
    returning id into v_sid;
    insert into public.workflow_stage_permissions(stage_id, party, permission) select v_sid, party, permission from public.workflow_stage_permissions where stage_id = s.id;
    insert into public.workflow_field_permissions(stage_id, party, field_key) select v_sid, party, field_key from public.workflow_field_permissions where stage_id = s.id;
    if s.stage_kind = 'submission' then v_sub := v_sid;
    else
      insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default) values
        (v_new, v_sid, 'return', v_sub, true), (v_new, v_sid, 'reject', null, true);
    end if;
    v_seq := v_seq + 10;
  end loop;
  update public.workflow_versions set status = 'retired' where template_id = v_tpl and status = 'active';
  update public.workflow_versions set status = 'active', published_at = now() where id = v_new;
end $$;
select app.tmp_enable_post_review('PR_A');
drop function app.tmp_enable_post_review(text);

-- 3) Final notice: the requester is told as soon as the request is fully approved, also on routes with a
--    post-review (the post-review result is announced separately, in-app).
create or replace function app.trg_request_final_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_code text; v_post boolean; v_cfo boolean; v_parent uuid; v_inform_cfo boolean; v_fc boolean;
begin
  select wt.code, wv.post_review_enabled,
         exists (select 1 from public.workflow_stages s join public.roles r on r.id = s.assignee_role_id
                  where s.version_id = wv.id and s.is_enabled and r.code = 'cfo'),
         exists (select 1 from public.workflow_stages s join public.roles r on r.id = s.assignee_role_id
                  where s.version_id = wv.id and s.is_enabled and r.code = 'fpi_team')
    into v_code, v_post, v_cfo, v_fc
    from public.workflow_instances wi
    join public.workflow_versions wv on wv.id = wi.workflow_version_id
    join public.workflow_templates wt on wt.id = wv.template_id
   where wi.id = new.active_instance_id;
  perform app.notify_prior_actors(new.id, new.active_instance_id, 'fully_approved',
    'fully_approved:' || new.active_instance_id::text, auth.uid(), false);
  v_inform_cfo := v_code = 'PAY_S' and not v_cfo and not coalesce(v_post, false);
  select coalesce(parent_company_id, id) into v_parent from public.companies where id = new.company_id;
  if (v_cfo and not coalesce(v_post, false)) or v_inform_cfo then
    perform app.notify_role((select id from public.roles where code = 'fpi_director'), v_parent, new.id, 'ceo_notice',
      'ceo_notice:' || new.active_instance_id::text, null, auth.uid());
  end if;
  if v_inform_cfo then
    perform app.notify_role((select id from public.roles where code = 'cfo'), v_parent, new.id, 'ceo_notice',
      'cfo_notice:' || new.active_instance_id::text, null, auth.uid());
  end if;
  if v_code = 'PR_A' and not v_fc and not coalesce(v_post, false) then
    perform app.notify_role((select id from public.roles where code = 'fpi_team'), v_parent, new.id, 'fc_notice',
      'fc_notice:' || new.active_instance_id::text, null, auth.uid());
  end if;
  return null;
end $$;

-- 4) Finance actions and inbox accept the parent-company finance roles and the post-review role list -----------
create or replace function public.record_payment(p_request uuid, p_amount numeric, p_paid_at date, p_method text,
                                                 p_bank_reference text, p_evidence_document uuid, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_id uuid; v_total numeric;
begin
  perform app.begin_correlation();
  select * into r from public.requests where id = p_request for update;
  if not found or not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  if r.request_type <> 'payment' or r.status not in ('approved','in_execution') then perform app.err('INVALID_STATE'); end if;
  if not app.has_finance_permission('payment.record', r.company_id) then perform app.err('NOT_AUTHORIZED'); end if;
  if p_amount is null or p_amount <= 0 then perform app.err('AMOUNT_REQUIRED'); end if;
  select coalesce(sum(amount), 0) into v_total from public.payment_records where request_id = p_request and status <> 'voided';
  if v_total + p_amount > r.total_amount then perform app.err('PAYMENT_EXCEEDS_APPROVED_AMOUNT'); end if;
  if p_evidence_document is not null and not exists (select 1 from public.documents where id = p_evidence_document and request_id = p_request) then
    perform app.err('INVALID_DOCUMENT');
  end if;
  insert into public.payment_records(request_id, amount, paid_at, method, bank_reference, evidence_document_id, recorded_by, note)
  values (p_request, p_amount, p_paid_at, p_method, nullif(btrim(p_bank_reference),''), p_evidence_document, v_uid, nullif(btrim(p_note),''))
  returning id into v_id;
  update public.requests set status = 'in_execution', lock_version = lock_version + 1 where id = p_request;
  perform app.audit('payment.recorded', 'payment_record', v_id, p_request, r.current_revision, null, null,
                    jsonb_build_object('amount', p_amount, 'method', p_method));
  return v_id;
end $$;

create or replace function public.confirm_payment(p_record uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); rec public.payment_records; r public.requests; v_paid numeric;
begin
  perform app.begin_correlation();
  select * into rec from public.payment_records where id = p_record for update;
  if not found or not app.can_view_request(rec.request_id) then perform app.err('NOT_FOUND'); end if;
  select * into r from public.requests where id = rec.request_id for update;
  if rec.status <> 'recorded' then perform app.err('INVALID_STATE'); end if;
  if not app.has_finance_permission('payment.confirm', r.company_id) then perform app.err('NOT_AUTHORIZED'); end if;
  if rec.recorded_by = v_uid then perform app.err('MAKER_CHECKER_VIOLATION'); end if;
  if rec.method = 'bank_transfer' and (rec.evidence_document_id is null or not exists (
      select 1 from public.document_versions dv where dv.document_id = rec.evidence_document_id and dv.status = 'active')) then
    perform app.err('PAYMENT_EVIDENCE_REQUIRED');
  end if;
  update public.payment_records set status = 'confirmed', confirmed_by = v_uid, confirmed_at = now() where id = p_record;
  update public.document_versions set is_locked = true where document_id = rec.evidence_document_id and status = 'active';
  perform app.audit('payment.confirmed', 'payment_record', p_record, r.id, r.current_revision, null, null, jsonb_build_object('amount', rec.amount));
  perform app.notify(r.requester_id, r.id, 'payment_recorded', 'payment_recorded:' || p_record::text);
  select coalesce(sum(amount), 0) into v_paid from public.payment_records where request_id = r.id and status = 'confirmed';
  if v_paid >= r.total_amount then perform app.open_post_review(r.id); end if;
  return jsonb_build_object('status', 'ok', 'paid', v_paid);
end $$;

create or replace function public.void_payment_record(p_record uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); rec public.payment_records; r public.requests;
begin
  perform app.begin_correlation();
  select * into rec from public.payment_records where id = p_record for update;
  if not found or not app.can_view_request(rec.request_id) then perform app.err('NOT_FOUND'); end if;
  select * into r from public.requests where id = rec.request_id;
  if rec.status <> 'recorded' then perform app.err('INVALID_STATE'); end if;
  if not (rec.recorded_by = v_uid or app.has_finance_permission('payment.confirm', r.company_id)) then perform app.err('NOT_AUTHORIZED'); end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 3 then perform app.err('REASON_REQUIRED'); end if;
  update public.payment_records set status = 'voided', note = coalesce(note || E'\n', '') || 'VOID: ' || btrim(p_reason) where id = p_record;
end $$;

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
     and app.has_finance_permission('payment.record', r.company_id) then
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

create or replace function public.my_inbox()
returns table(task_id uuid, request_id uuid, stage_key text, stage_name_vi text, stage_name_en text, due_at timestamptz,
              created_at timestamptz, revision_no int, is_overdue boolean, kind text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.request_id, s.stage_key, s.name_vi, s.name_en, t.due_at, t.created_at, t.revision_no,
         (t.due_at is not null and t.due_at < now()), 'approval'
  from public.approval_tasks t join public.workflow_stages s on s.id = t.stage_id
  where t.status = 'pending' and app.can_act_on_task(t.id)
  union all
  select pr.id, pr.request_id, 'post_review', 'Hậu kiểm', 'Post-review', pr.due_at, pr.created_at, r.current_revision,
         (pr.due_at < now()), 'post_review'
  from public.post_reviews pr join public.requests r on r.id = pr.request_id
  where pr.status = 'pending' and app.is_post_reviewer(pr.reviewer_company_id)
  union all
  select rec.id, rec.request_id, 'payment_confirmation', 'Xác nhận thanh toán', 'Confirm payment', null, rec.recorded_at, r.current_revision,
         false, 'payment_confirmation'
  from public.payment_records rec join public.requests r on r.id = rec.request_id
  where rec.status = 'recorded' and rec.recorded_by <> auth.uid() and app.has_finance_permission('payment.confirm', r.company_id)
$$;

create or replace function public.complete_post_review(p_review uuid, p_result text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); pr public.post_reviews; r public.requests;
begin
  perform app.begin_correlation();
  if p_result not in ('ok','exception') then perform app.err('INVALID_ACTION'); end if;
  select * into pr from public.post_reviews where id = p_review for update;
  if not found or not app.can_view_request(pr.request_id) then perform app.err('NOT_FOUND'); end if;
  if pr.status <> 'pending' then perform app.err('INVALID_STATE'); end if;
  if not app.is_post_reviewer(pr.reviewer_company_id) then
    perform app.err('NOT_AUTHORIZED');
  end if;
  if p_result = 'exception' and coalesce(char_length(btrim(p_note)), 0) < 5 then perform app.err('REASON_REQUIRED'); end if;
  select * into r from public.requests where id = pr.request_id for update;
  update public.post_reviews set status = p_result, result_note = nullif(btrim(p_note),''), reviewed_by = v_uid, reviewed_at = now() where id = p_review;
  update public.requests set status = 'completed', completed_at = now(), lock_version = lock_version + 1 where id = r.id;
  insert into public.approval_actions(request_id, actor_id, action, revision_no, comment, idempotency_key, instance_id)
  values (r.id, v_uid, 'complete_post_review', r.current_revision, coalesce(p_result || ': ' || nullif(btrim(p_note),''), p_result),
          'post_review:' || p_review::text, pr.instance_id);
  perform app.audit('post_review.completed', 'post_review', p_review, r.id, r.current_revision, null, null,
                    jsonb_build_object('result', p_result, 'note', p_note));
  if p_result = 'exception' then
    perform app.notify(r.requester_id, r.id, 'post_review_exception', 'post_review_exception:' || p_review::text);
  end if;
  return jsonb_build_object('status', 'ok');
end $$;
