-- Workflow engine: submission, approval tasks, return, reject, post-review, payment execution

create or replace function app.stage_status(p_kind text) returns text language sql immutable as $$
  select case p_kind when 'review' then 'in_review' when 'approval' then 'pending_approval' else 'returned' end
$$;

create or replace function app.next_stage(p_version uuid, p_after_seq int) returns public.workflow_stages
language sql stable security definer set search_path = '' as $$
  select * from public.workflow_stages where version_id = p_version and seq > p_after_seq and is_enabled order by seq limit 1
$$;

create or replace function app.prev_stage(p_version uuid, p_before_seq int) returns public.workflow_stages
language sql stable security definer set search_path = '' as $$
  select * from public.workflow_stages where version_id = p_version and seq < p_before_seq and is_enabled order by seq desc limit 1
$$;

create or replace function app.stage_company(p_stage public.workflow_stages, p_request_company uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select case p_stage.assignment_company
    when 'request' then p_request_company
    when 'parent' then coalesce((select parent_company_id from public.companies where id = p_request_company), p_request_company)
    else null end
$$;

-- Create the pending task for a stage and notify eligible people
create or replace function app.open_task(p_instance uuid, p_stage public.workflow_stages, p_revision int, p_event text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r record; v_task uuid; v_company uuid; v_uid uuid;
begin
  select rq.* into r from public.requests rq join public.workflow_instances wi on wi.request_id = rq.id where wi.id = p_instance;
  v_company := app.stage_company(p_stage, r.company_id);
  insert into public.approval_tasks(instance_id, request_id, stage_id, seq, revision_no, assignee_role_id, assignee_user_id,
                                    assignee_company_id, due_at)
  values (p_instance, r.id, p_stage.id, p_stage.seq, p_revision, p_stage.assignee_role_id, p_stage.assignee_user_id, v_company,
          case when p_stage.sla_hours is not null then now() + make_interval(hours => p_stage.sla_hours) end)
  returning id into v_task;
  update public.workflow_instances set current_stage_id = p_stage.id where id = p_instance;
  update public.requests set status = app.stage_status(p_stage.stage_kind) where id = r.id;
  if p_stage.notify_on_assign then
    if p_stage.assignee_user_id is not null then
      perform app.notify(p_stage.assignee_user_id, r.id, p_event, p_event || ':' || v_task::text, p_stage.id);
    else
      perform app.notify_role(p_stage.assignee_role_id, v_company, r.id, p_event, p_event || ':' || v_task::text, p_stage.id,
                              case when app.setting_bool('allow_self_approval', false) then null else r.requester_id end);
    end if;
  end if;
  return v_task;
end $$;

create or replace function app.idempotent_hit(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a record;
begin
  if p_key is null or char_length(p_key) < 8 or char_length(p_key) > 100 then perform app.err('IDEMPOTENCY_KEY_REQUIRED'); end if;
  select * into a from public.approval_actions where idempotency_key = p_key;
  if not found then return null; end if;
  if a.actor_id <> auth.uid() then perform app.err('IDEMPOTENCY_CONFLICT'); end if;
  return jsonb_build_object('status', 'duplicate', 'action', a.action, 'request_id', a.request_id, 'revision', a.revision_no);
end $$;

-- ---------------------------------------------------------------------------
-- Submit / resubmit
-- ---------------------------------------------------------------------------
create or replace function public.submit_request(p_request uuid, p_lock_version int, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_hit jsonb; v_errs text[]; v_template uuid; v_version uuid; v_route text;
        inst record; v_instance uuid; v_rev int; v_snap jsonb; v_prev jsonb; v_changed text[]; v_sensitive boolean;
        v_first public.workflow_stages; v_sub_stage uuid; v_is_resubmit boolean; v_action uuid; v_task uuid;
begin
  perform app.begin_correlation();
  v_hit := app.idempotent_hit(p_idempotency_key);
  if v_hit is not null then return v_hit; end if;
  if not public.check_rate_limit('submit', 30, 60) then perform app.err('RATE_LIMITED'); end if;
  r := app.lock_request(p_request, p_lock_version);
  if r.requester_id <> v_uid then perform app.err('ONLY_REQUESTER_SUBMITS'); end if;
  if r.status = 'draft' then v_is_resubmit := false;
  elsif r.status = 'returned' then
    select * into inst from public.workflow_instances where id = r.active_instance_id;
    if not exists (select 1 from public.workflow_stages s where s.id = inst.current_stage_id and s.stage_kind = 'submission') then
      perform app.err('INVALID_STATE');
    end if;
    v_is_resubmit := true;
  else perform app.err('INVALID_STATE', r.status);
  end if;

  if r.request_type = 'purchase' then perform app.recalc_purchase(p_request); else perform app.recalc_payment(p_request); end if;
  select * into r from public.requests where id = p_request;
  v_errs := app.validate_for_submit(p_request);
  if array_length(v_errs, 1) > 0 then perform app.err('VALIDATION_FAILED', array_to_string(v_errs, ';')); end if;

  -- Route is always computed on the server from classification + total payable (VAT inclusive)
  v_template := app.resolve_route(r.request_type, r.classification, r.total_amount);
  select route_code into v_route from public.workflow_templates where id = v_template;

  -- Revision
  v_rev := r.current_revision + 1;
  v_snap := app.snapshot_request(p_request);
  select snapshot into v_prev from public.request_revisions where request_id = p_request and revision_no = r.current_revision;
  select coalesce(array_agg(k), '{}') into v_changed from (
    select key k from jsonb_each(v_snap) e where v_prev is null or (v_prev->e.key) is distinct from e.value) x;
  v_sensitive := v_prev is not null and v_changed && (app.sensitive_fields() || array['total_amount']);
  insert into public.request_revisions(request_id, revision_no, snapshot, content_hash, changed_fields, sensitive_changed, reason, created_by)
  values (p_request, v_rev, v_snap, encode(extensions.digest(v_snap::text, 'sha256'), 'hex'), v_changed, v_sensitive,
          case when v_is_resubmit then 'resubmit' else 'submit' end, v_uid);

  -- Workflow instance: keep the assigned version when the route is unchanged; otherwise supersede
  v_instance := null;
  if v_is_resubmit then
    if (select wv.template_id from public.workflow_versions wv where wv.id = inst.workflow_version_id) = v_template then
      v_instance := inst.id; v_version := inst.workflow_version_id;
    end if;
  end if;
  if v_instance is null then
    if v_is_resubmit then
      update public.workflow_instances set status = 'superseded', ended_at = now() where id = inst.id;
      update public.approval_tasks set status = 'superseded', is_valid = false, invalidated_at = now(), invalidated_reason = 'route_changed'
        where instance_id = inst.id and status in ('pending','approved') ;
      perform app.audit('workflow.route_changed', 'workflow_instance', inst.id, p_request, v_rev, null,
                        jsonb_build_object('route', inst.route_code), jsonb_build_object('route', v_route));
    end if;
    select id into v_version from public.workflow_versions where template_id = v_template and status = 'active';
    if v_version is null then perform app.err('NO_ACTIVE_WORKFLOW_VERSION'); end if;
    insert into public.workflow_instances(request_id, workflow_version_id, route_code, started_revision)
    values (p_request, v_version, v_route, v_rev) returning id into v_instance;
  end if;
  -- Every previous approval in this instance is now stale: the content was reopened for correction
  update public.approval_tasks set is_valid = false, invalidated_at = now(),
         invalidated_reason = coalesce(invalidated_reason, 'resubmitted_revision_' || v_rev)
    where instance_id = v_instance and status = 'approved' and is_valid;

  -- Lock all current documents (they become evidence of this revision)
  update public.document_versions set is_locked = true where request_id = p_request and status = 'active' and not is_locked;

  update public.requests set route_code = v_route, current_revision = v_rev, active_instance_id = v_instance,
         submitted_at = coalesce(submitted_at, now()), lock_version = lock_version + 1
  where id = p_request;

  select id into v_sub_stage from public.workflow_stages where version_id = v_version and seq = 0;
  insert into public.approval_actions(request_id, instance_id, stage_id, actor_id, action, revision_no, idempotency_key)
  values (p_request, v_instance, v_sub_stage, v_uid, case when v_is_resubmit then 'resubmit' else 'submit' end, v_rev, p_idempotency_key)
  returning id into v_action;

  v_first := app.next_stage(v_version, 0);
  if v_first.id is null then perform app.err('WORKFLOW_HAS_NO_STAGES'); end if;
  v_task := app.open_task(v_instance, v_first, v_rev, 'approval_required');

  perform app.audit(case when v_is_resubmit then 'request.resubmitted' else 'request.submitted' end, 'request', p_request, p_request,
                    v_rev, 'submission', null, jsonb_build_object('route', v_route, 'amount', r.total_amount, 'changed', v_changed,
                    'sensitive_changed', v_sensitive));
  perform app.notify(v_uid, p_request, case when v_is_resubmit then 'request_resubmitted' else 'request_submitted' end,
                     'submitted:' || v_action::text, v_first.id);
  return jsonb_build_object('status', 'ok', 'route', v_route, 'revision', v_rev, 'task_id', v_task);
end $$;

-- ---------------------------------------------------------------------------
-- Approve / confirm review / return / reject
-- ---------------------------------------------------------------------------
create or replace function public.act_on_task(p_task uuid, p_action text, p_expected_revision int, p_comment text,
                                              p_idempotency_key text, p_return_to_stage uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); v_hit jsonb; t public.approval_tasks; r public.requests; inst public.workflow_instances;
        st public.workflow_stages; v_next public.workflow_stages; v_target public.workflow_stages; v_action uuid; v_perm text;
        v_missing text[]; v_comment text := nullif(btrim(p_comment), '');
begin
  perform app.begin_correlation();
  if p_action not in ('approve','confirm_review','return','reject') then perform app.err('INVALID_ACTION'); end if;
  v_hit := app.idempotent_hit(p_idempotency_key);
  if v_hit is not null then return v_hit; end if;
  if not public.check_rate_limit('decision', 60, 60) then perform app.err('RATE_LIMITED'); end if;

  select * into t from public.approval_tasks where id = p_task;
  if not found or not app.can_view_request(t.request_id) then perform app.err('NOT_FOUND'); end if;
  -- lock order: request, then task (serialises concurrent decisions on the same request)
  select * into r from public.requests where id = t.request_id for update;
  select * into t from public.approval_tasks where id = p_task for update;
  select * into inst from public.workflow_instances where id = t.instance_id;
  select * into st from public.workflow_stages where id = t.stage_id;

  if t.status <> 'pending' then perform app.err('TASK_NOT_PENDING'); end if;
  if inst.status <> 'active' or inst.current_stage_id <> t.stage_id or r.active_instance_id <> inst.id then
    perform app.err('TASK_NOT_CURRENT');
  end if;
  if p_expected_revision is distinct from r.current_revision or t.revision_no <> r.current_revision then
    perform app.err('STALE_REVISION');
  end if;
  if not app.can_act_on_task(p_task) then perform app.err('NOT_AUTHORIZED'); end if;
  if not (p_action = any(st.allowed_actions)) then perform app.err('ACTION_NOT_ALLOWED_AT_STAGE'); end if;
  v_perm := case p_action when 'confirm_review' then 'approve' else p_action end;
  if not exists (select 1 from public.workflow_stage_permissions sp where sp.stage_id = st.id and sp.party = 'assignee' and sp.permission = v_perm) then
    perform app.err('ACTION_NOT_ALLOWED_AT_STAGE');
  end if;
  if p_action in ('return','reject') and (v_comment is null or char_length(v_comment) < 3) then perform app.err('REASON_REQUIRED'); end if;

  insert into public.approval_actions(request_id, task_id, instance_id, stage_id, actor_id, action, revision_no, comment, idempotency_key)
  values (r.id, t.id, inst.id, st.id, v_uid, p_action, r.current_revision, v_comment, p_idempotency_key) returning id into v_action;

  if p_action in ('approve','confirm_review') then
    v_missing := app.missing_documents(r.id, st.stage_key);
    if array_length(v_missing, 1) > 0 then perform app.err('DOCUMENTS_MISSING', array_to_string(v_missing, ',')); end if;
    update public.approval_tasks set status = 'approved', completed_at = now(), completed_by = v_uid, decision_comment = v_comment where id = t.id;
    v_next := app.next_stage(inst.workflow_version_id, st.seq);
    if v_next.id is not null then
      perform app.open_task(inst.id, v_next, r.current_revision, 'approval_required');
      perform app.notify(r.requester_id, r.id, 'stage_approved', 'stage_approved:' || t.id::text, st.id);
    else
      update public.workflow_instances set status = 'completed', ended_at = now(), current_stage_id = null where id = inst.id;
      update public.requests set status = 'approved', approved_at = now() where id = r.id;
      insert into public.verification_tokens(request_id, revision_no) values (r.id, r.current_revision) on conflict do nothing;
      perform app.notify(r.requester_id, r.id, 'fully_approved', 'fully_approved:' || inst.id::text, st.id);
    end if;
    perform app.audit('task.' || p_action, 'approval_task', t.id, r.id, r.current_revision, st.stage_key, null,
                      jsonb_build_object('comment', v_comment));

  elsif p_action = 'return' then
    if p_return_to_stage is null then
      select s.* into v_target from public.workflow_transitions tr join public.workflow_stages s on s.id = tr.to_stage_id
        where tr.from_stage_id = st.id and tr.action = 'return' and tr.is_default and s.is_enabled limit 1;
      if v_target.id is null then v_target := app.prev_stage(inst.workflow_version_id, st.seq); end if;
    else
      select s.* into v_target from public.workflow_stages s where s.id = p_return_to_stage and s.version_id = inst.workflow_version_id
        and s.is_enabled and s.seq < st.seq
        and (exists (select 1 from public.workflow_transitions tr where tr.from_stage_id = st.id and tr.action = 'return' and tr.to_stage_id = s.id)
             or s.id = (app.prev_stage(inst.workflow_version_id, st.seq)).id);
      if v_target.id is null then perform app.err('INVALID_RETURN_DESTINATION'); end if;
    end if;
    if v_target.id is null then perform app.err('INVALID_RETURN_DESTINATION'); end if;
    update public.approval_tasks set status = 'returned', completed_at = now(), completed_by = v_uid, decision_comment = v_comment where id = t.id;
    -- approvals from the destination stage onwards must be given again (history is preserved, only validity changes)
    update public.approval_tasks set is_valid = false, invalidated_at = now(), invalidated_reason = 'returned_by_' || st.stage_key
      where instance_id = inst.id and status = 'approved' and is_valid and seq >= v_target.seq;
    insert into public.return_actions(approval_action_id, request_id, from_stage_id, to_stage_id, reason)
      values (v_action, r.id, st.id, v_target.id, v_comment);
    if v_target.stage_kind = 'submission' then
      update public.workflow_instances set current_stage_id = v_target.id where id = inst.id;
      update public.requests set status = 'returned', lock_version = lock_version + 1 where id = r.id;
      perform app.notify(r.requester_id, r.id, 'request_returned', 'returned:' || v_action::text, st.id, jsonb_build_object('reason', v_comment));
    else
      perform app.open_task(inst.id, v_target, r.current_revision, 'request_returned');
    end if;
    perform app.audit('task.return', 'approval_task', t.id, r.id, r.current_revision, st.stage_key, null,
                      jsonb_build_object('reason', v_comment, 'to_stage', v_target.stage_key));

  else -- reject
    update public.approval_tasks set status = 'rejected', completed_at = now(), completed_by = v_uid, decision_comment = v_comment where id = t.id;
    update public.workflow_instances set status = 'rejected', ended_at = now() where id = inst.id;
    update public.requests set status = 'rejected', rejected_at = now(), lock_version = lock_version + 1 where id = r.id;
    perform app.notify(r.requester_id, r.id, 'request_rejected', 'rejected:' || v_action::text, st.id, jsonb_build_object('reason', v_comment));
    perform app.audit('task.reject', 'approval_task', t.id, r.id, r.current_revision, st.stage_key, null, jsonb_build_object('reason', v_comment));
  end if;

  update public.requests set lock_version = lock_version + 1 where id = r.id;
  return jsonb_build_object('status', 'ok', 'action', p_action, 'request_id', r.id,
                            'request_status', (select status from public.requests where id = r.id));
end $$;

-- ---------------------------------------------------------------------------
-- Execution & post-review
-- ---------------------------------------------------------------------------
create or replace function app.open_post_review(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; wv record; v_company uuid; v_id uuid;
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
    perform app.notify_role(wv.post_review_role_id, v_company, p_request, 'post_review_required', 'post_review:' || v_id::text);
  end if;
end $$;

create or replace function public.record_purchase_execution(p_request uuid, p_po_reference text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests;
begin
  perform app.begin_correlation();
  select * into r from public.requests where id = p_request for update;
  if not found or not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  if r.request_type <> 'purchase' or r.status <> 'approved' then perform app.err('INVALID_STATE'); end if;
  if not (r.requester_id = v_uid or app.has_permission('purchase.record_execution', r.company_id, r.department_id)) then
    perform app.err('NOT_AUTHORIZED');
  end if;
  if coalesce(char_length(btrim(p_po_reference)), 0) < 2 then perform app.err('PO_REFERENCE_REQUIRED'); end if;
  update public.purchase_requests set po_reference = btrim(p_po_reference), execution_recorded_at = now(), execution_recorded_by = v_uid
    where request_id = p_request;
  update public.requests set status = 'in_execution', lock_version = lock_version + 1 where id = p_request;
  perform app.audit('purchase.execution_recorded', 'request', p_request, p_request, r.current_revision, null, null,
                    jsonb_build_object('po_reference', p_po_reference, 'key', p_idempotency_key));
  perform app.open_post_review(p_request);
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.record_payment(p_request uuid, p_amount numeric, p_paid_at date, p_method text,
                                                 p_bank_reference text, p_evidence_document uuid, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_id uuid; v_total numeric;
begin
  perform app.begin_correlation();
  select * into r from public.requests where id = p_request for update;
  if not found or not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  if r.request_type <> 'payment' or r.status not in ('approved','in_execution') then perform app.err('INVALID_STATE'); end if;
  if not app.has_permission('payment.record', r.company_id) then perform app.err('NOT_AUTHORIZED'); end if;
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

-- Checker step: a different authorised person confirms the payment execution
create or replace function public.confirm_payment(p_record uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); rec public.payment_records; r public.requests; v_paid numeric;
begin
  perform app.begin_correlation();
  select * into rec from public.payment_records where id = p_record for update;
  if not found or not app.can_view_request(rec.request_id) then perform app.err('NOT_FOUND'); end if;
  select * into r from public.requests where id = rec.request_id for update;
  if rec.status <> 'recorded' then perform app.err('INVALID_STATE'); end if;
  if not app.has_permission('payment.confirm', r.company_id) then perform app.err('NOT_AUTHORIZED'); end if;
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
  if not (rec.recorded_by = v_uid or app.has_permission('payment.confirm', r.company_id)) then perform app.err('NOT_AUTHORIZED'); end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 3 then perform app.err('REASON_REQUIRED'); end if;
  update public.payment_records set status = 'voided', note = coalesce(note || E'\n', '') || 'VOID: ' || btrim(p_reason) where id = p_record;
end $$;

create or replace function public.complete_post_review(p_review uuid, p_result text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); pr public.post_reviews; r public.requests;
begin
  perform app.begin_correlation();
  if p_result not in ('ok','exception') then perform app.err('INVALID_ACTION'); end if;
  select * into pr from public.post_reviews where id = p_review for update;
  if not found or not app.can_view_request(pr.request_id) then perform app.err('NOT_FOUND'); end if;
  if pr.status <> 'pending' then perform app.err('INVALID_STATE'); end if;
  if not (app.user_has_role(v_uid, pr.reviewer_role_id, pr.reviewer_company_id)
          and app.has_permission('post_review.perform', pr.reviewer_company_id)) then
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

-- ---------------------------------------------------------------------------
-- Comments, duplicate, notifications, preferences
-- ---------------------------------------------------------------------------
create or replace function public.add_comment(p_request uuid, p_body text, p_mentions uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); v_id uuid; r record; m uuid; v_mentions uuid[] := '{}';
begin
  perform app.begin_correlation();
  if not app.can_comment(p_request) then perform app.err('NOT_AUTHORIZED'); end if;
  if not public.check_rate_limit('comment', 30, 60) then perform app.err('RATE_LIMITED'); end if;
  select * into r from public.requests where id = p_request;
  insert into public.comments(request_id, author_id, body, revision_no) values (p_request, v_uid, btrim(p_body), r.current_revision)
  returning id into v_id;
  -- mentioned users are only notified if they are themselves allowed to see the request
  foreach m in array coalesce(p_mentions, '{}') loop
    if m <> v_uid and exists (select 1 from public.profiles where id = m and is_active) then
      if app.can_view_request_as(m, p_request) then v_mentions := v_mentions || m; end if;
    end if;
  end loop;
  update public.comments set mentions = v_mentions where id = v_id;
  foreach m in array v_mentions loop
    perform app.notify(m, p_request, 'mentioned', 'mention:' || v_id::text);
  end loop;
  if r.requester_id <> v_uid and not (r.requester_id = any(v_mentions)) then
    perform app.notify(r.requester_id, p_request, 'comment_added', 'comment:' || v_id::text);
  end if;
  return v_id;
end $$;

create or replace function public.duplicate_request(p_request uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_new uuid; v_map jsonb := '{}'::jsonb; i record; v_item uuid;
begin
  perform app.begin_correlation();
  select * into r from public.requests where id = p_request;
  if not found or not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  if not app.is_member(v_uid, r.company_id, r.department_id) then perform app.err('NOT_A_MEMBER'); end if;
  v_new := public.create_request(r.request_type, r.company_id, r.department_id, left(r.title, 190) || ' (copy)', r.classification);
  update public.requests set duplicated_from = p_request where id = v_new;
  insert into public.request_relationships(from_request_id, to_request_id, relation_type) values (v_new, p_request, 'duplicated_from');
  if r.request_type = 'purchase' then
    update public.purchase_requests n set delivery_location = o.delivery_location, purpose = o.purpose
      from public.purchase_requests o where o.request_id = p_request and n.request_id = v_new;
    insert into public.purchase_request_items(request_id, line_no, item_code, item_name, specification, unit, quantity, unit_price, notes)
    select v_new, line_no, item_code, item_name, specification, unit, quantity, unit_price, notes
      from public.purchase_request_items where request_id = p_request;
    perform app.recalc_purchase(v_new);
  else
    -- invoices, GRN and payment evidence are never carried over automatically
    update public.payment_requests n set payment_purpose = o.payment_purpose, payment_type = o.payment_type, payment_method = o.payment_method,
      beneficiary_name = o.beneficiary_name, bank_account_no = o.bank_account_no, bank_name = o.bank_name, supplier_id = o.supplier_id
      from public.payment_requests o where o.request_id = p_request and n.request_id = v_new;
    insert into public.payment_request_items(request_id, line_no, description, amount, notes)
    select v_new, line_no, description, amount, notes from public.payment_request_items where request_id = p_request;
    perform app.recalc_payment(v_new);
  end if;
  perform app.audit('request.duplicated', 'request', v_new, v_new, 0, null, null, jsonb_build_object('source', p_request));
  return v_new;
end $$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns int language plpgsql security definer set search_path = '' as $$
declare v int;
begin
  perform app.require_user();
  update public.notifications set read_at = now()
    where user_id = auth.uid() and read_at is null and (p_ids is null or id = any(p_ids));
  get diagnostics v = row_count; return v;
end $$;

create or replace function public.set_my_preferences(p_locale text, p_email_notifications boolean default null, p_sidebar_collapsed boolean default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_user();
  if p_locale is not null and p_locale not in ('vi','en') then perform app.err('INVALID_LOCALE'); end if;
  insert into public.user_preferences(user_id, locale, email_notifications, sidebar_collapsed)
  values (auth.uid(), coalesce(p_locale, 'vi'), coalesce(p_email_notifications, true), coalesce(p_sidebar_collapsed, false))
  on conflict (user_id) do update set
    locale = coalesce(p_locale, public.user_preferences.locale),
    email_notifications = coalesce(p_email_notifications, public.user_preferences.email_notifications),
    sidebar_collapsed = coalesce(p_sidebar_collapsed, public.user_preferences.sidebar_collapsed),
    updated_at = now();
end $$;

-- Current user's permission set (for permission-aware navigation; the server still enforces each action)
create or replace function public.my_permissions()
returns table(permission text, company_id uuid) language sql stable security definer set search_path = '' as $$
  select distinct pm.code, ur.company_id from public.user_roles ur
  join public.role_permissions rp on rp.role_id = ur.role_id join public.permissions pm on pm.id = rp.permission_id
  join public.profiles p on p.id = ur.user_id and p.is_active
  where ur.user_id = auth.uid() and ur.is_active
$$;

-- Pending tasks the current user can act on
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
  where pr.status = 'pending' and app.user_has_role(auth.uid(), pr.reviewer_role_id, pr.reviewer_company_id)
    and app.has_permission('post_review.perform', pr.reviewer_company_id)
  union all
  select rec.id, rec.request_id, 'payment_confirmation', 'Xác nhận thanh toán', 'Confirm payment', null, rec.recorded_at, r.current_revision,
         false, 'payment_confirmation'
  from public.payment_records rec join public.requests r on r.id = rec.request_id
  where rec.status = 'recorded' and rec.recorded_by <> auth.uid() and app.has_permission('payment.confirm', r.company_id)
$$;

-- ---------------------------------------------------------------------------
-- Scheduled jobs (service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_overdue_notifications() returns int
language plpgsql security definer set search_path = '' as $$
declare t record; n int := 0; v_stage public.workflow_stages;
begin
  for t in select at.* , r.company_id from public.approval_tasks at join public.requests r on r.id = at.request_id
           where at.status = 'pending' and at.due_at < now() loop
    select * into v_stage from public.workflow_stages where id = t.stage_id;
    if t.assignee_user_id is not null then
      perform app.notify(t.assignee_user_id, t.request_id, 'overdue_approval', 'overdue:' || t.id::text, t.stage_id);
    else
      perform app.notify_role(t.assignee_role_id, t.assignee_company_id, t.request_id, 'overdue_approval', 'overdue:' || t.id::text, t.stage_id);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.claim_email_batch(p_limit int default 20)
returns setof public.email_outbox language plpgsql security definer set search_path = '' as $$
begin
  -- release rows stuck in 'sending' for more than 10 minutes
  update public.email_outbox set status = 'failed', last_error = 'stale lock released', next_attempt_at = now()
    where status = 'sending' and locked_at < now() - interval '10 minutes';
  return query
  update public.email_outbox o set status = 'sending', locked_at = now()
  where o.id in (select id from public.email_outbox where status in ('pending','failed') and next_attempt_at <= now()
                 order by created_at limit p_limit for update skip locked)
  returning o.*;
end $$;

create or replace function public.complete_email(p_id uuid, p_ok boolean, p_provider text, p_message_id text, p_error text, p_suppressed boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_suppressed then
    update public.email_outbox set status = 'suppressed', provider = p_provider, last_error = p_error, locked_at = null where id = p_id;
  elsif p_ok then
    update public.email_outbox set status = 'sent', sent_at = now(), provider = p_provider, provider_message_id = p_message_id,
      last_error = null, locked_at = null where id = p_id;
  else
    update public.email_outbox set retry_count = retry_count + 1, last_error = left(p_error, 2000), provider = p_provider, locked_at = null,
      status = case when retry_count + 1 >= max_retries then 'dead' else 'failed' end,
      next_attempt_at = now() + make_interval(mins => least(power(2, retry_count + 1)::int, 240))
    where id = p_id;
  end if;
end $$;

-- Public verification of a QR code: confirms authenticity only, without amounts, names or content
create or replace function public.verify_document(p_token text)
returns table(request_no text, request_type text, revision_no int, status text, approved_at timestamptz, is_current_revision boolean)
language sql stable security definer set search_path = '' as $$
  select r.request_no, r.request_type, vt.revision_no, r.status, r.approved_at, (r.current_revision = vt.revision_no)
  from public.verification_tokens vt join public.requests r on r.id = vt.request_id
  where vt.token = p_token and char_length(p_token) = 36
$$;
