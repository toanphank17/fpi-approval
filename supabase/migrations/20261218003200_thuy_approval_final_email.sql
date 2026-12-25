-- Tom (2026-12-25):
--  * "Ms Thùy", not "Mrs Thùy".
--  * Ms Thùy approves after the CFO on every route that has a CFO step (ĐNMH S, ĐNMH B, ĐNTT S/A/B).
--    Mr Lu stays notification-only (CEO notice after the last approval).
--  * Notices are in-app only. The only per-request email goes to the requester once the request is fully
--    approved (settings email_events / email_requester_only). The weekly CFO summary email is unchanged.
--  * Step "FPI (FC) duyệt" is renamed "FPI duyệt" on every route.
-- Requests already in progress finish on the version they started on.

update public.profiles set full_name = 'Ms Thùy' where full_name = 'Mrs Thùy';

-- A role of its own, so that only Ms Thùy (not Mr Lu, who also holds the CEO role) gets the approval step.
insert into public.roles(code, name_vi, name_en, is_administrative) values
  ('ceo_approver', 'CEO ký duyệt (Ms Thùy)', 'CEO approver (Ms Thùy)', false)
on conflict (code) do nothing;

insert into public.system_settings(key, value, description) values
  ('email_events', '["fully_approved"]', 'Request events that are also sent by email (all others are in-app notices only)'),
  ('email_requester_only', 'true', 'Request emails go to the requester only (approvers get in-app notices)')
on conflict (key) do nothing;

-- Label-only update of published versions: the lock is lifted for it (no step, order, role or permission change).
alter table public.workflow_stages disable trigger trg_guard_wf_stages;
update public.workflow_stages set name_vi = 'FPI duyệt', name_en = 'FPI approval' where stage_key = 'fc_approval';
alter table public.workflow_stages enable trigger trg_guard_wf_stages;

-- New version = the active one, plus a Ms Thùy step right after the CFO step.
create or replace function app.tmp_add_ceo_step(p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tpl uuid; src public.workflow_versions; v_new uuid; v_sub uuid; v_sid uuid; s public.workflow_stages;
        v_role uuid; v_seq int := 0; v_cfo boolean;
begin
  select id into v_tpl from public.workflow_templates where code = p_code;
  if v_tpl is null then return; end if;
  select * into src from public.workflow_versions where template_id = v_tpl and status = 'active';
  if not found then return; end if;
  if exists (select 1 from public.workflow_stages where version_id = src.id and stage_key = 'ceo_approval') then return; end if;
  select exists (select 1 from public.workflow_stages st join public.roles r on r.id = st.assignee_role_id
                  where st.version_id = src.id and st.is_enabled and r.code = 'cfo') into v_cfo;
  if not v_cfo then return; end if;
  select id into v_role from public.roles where code = 'ceo_approver';

  delete from public.workflow_transitions t using public.workflow_versions v where t.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_field_permissions fp using public.workflow_stages st, public.workflow_versions v
    where fp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stage_permissions sp using public.workflow_stages st, public.workflow_versions v
    where sp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stages st using public.workflow_versions v where st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_versions where template_id = v_tpl and status = 'draft';

  insert into public.workflow_versions(template_id, version_no, status, post_review_enabled, post_review_role_id, notes)
  values (v_tpl, (select max(version_no) + 1 from public.workflow_versions where template_id = v_tpl), 'draft',
          src.post_review_enabled, src.post_review_role_id, 'DP routes 2026-12-25 (Ms Thùy approves after the CFO)')
  returning id into v_new;

  for s in select * from public.workflow_stages where version_id = src.id and is_enabled order by seq loop
    insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, is_enabled, assignment_type, assignee_role_id,
      assignee_user_id, assignment_company, allowed_actions, sla_hours, notify_on_assign, completion_rule, hide_in_print)
    values (v_new, s.stage_key, v_seq, s.name_vi, s.name_en, s.stage_kind, true, s.assignment_type, s.assignee_role_id,
      s.assignee_user_id, s.assignment_company, s.allowed_actions, s.sla_hours, s.notify_on_assign, s.completion_rule, s.hide_in_print)
    returning id into v_sid;
    insert into public.workflow_stage_permissions(stage_id, party, permission) select v_sid, party, permission from public.workflow_stage_permissions where stage_id = s.id;
    insert into public.workflow_field_permissions(stage_id, party, field_key) select v_sid, party, field_key from public.workflow_field_permissions where stage_id = s.id;
    if s.stage_kind = 'submission' then
      v_sub := v_sid;
    else
      insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default) values
        (v_new, v_sid, 'return', v_sub, true), (v_new, v_sid, 'reject', null, true);
    end if;
    v_seq := v_seq + 10;
    if s.assignee_role_id = (select id from public.roles where code = 'cfo') then
      insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, assignment_type, assignee_role_id,
        assignment_company, allowed_actions, sla_hours, hide_in_print)
      values (v_new, 'ceo_approval', v_seq, 'Ms Thùy phê duyệt', 'Ms Thùy approval', 'approval', 'role', v_role, 'parent',
        array['approve','return','reject','comment'], 24, false)
      returning id into v_sid;
      insert into public.workflow_stage_permissions(stage_id, party, permission)
        select v_sid, 'assignee', p from unnest(array['approve','return','reject','comment','download']) p;
      insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default) values
        (v_new, v_sid, 'return', v_sub, true), (v_new, v_sid, 'reject', null, true);
      v_seq := v_seq + 10;
    end if;
  end loop;

  update public.workflow_versions set status = 'retired' where template_id = v_tpl and status = 'active';
  update public.workflow_versions set status = 'active', published_at = now() where id = v_new;
end $$;

select app.tmp_add_ceo_step(c) from unnest(array['PR_S', 'PR_B', 'PAY_S', 'PAY_A', 'PAY_B']) c;
drop function app.tmp_add_ceo_step(text);

-- In-app notice always; email only for the events listed in email_events, and only to the requester when
-- email_requester_only is on. The user's own "email notifications" preference still applies.
create or replace function app.notify(p_user uuid, p_request uuid, p_event text, p_key text, p_stage uuid default null, p_extra jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_payload jsonb; v_pref record; v_prof record; v_events jsonb; v_mail boolean;
begin
  select id, email, is_active, is_demo into v_prof from public.profiles where id = p_user;
  if not found or not v_prof.is_active then return; end if;
  v_payload := app.request_email_payload(p_request, p_event, p_stage) || coalesce(p_extra, '{}'::jsonb)
               || jsonb_build_object('is_demo_recipient', v_prof.is_demo);
  insert into public.notifications(user_id, request_id, event_type, params)
  values (p_user, p_request, p_event, v_payload - 'amount' - 'is_demo_recipient');

  select value into v_events from public.system_settings where key = 'email_events';
  v_mail := v_events is null or (jsonb_typeof(v_events) = 'array' and v_events ? p_event);
  if v_mail and app.setting_bool('email_requester_only', false) then
    v_mail := exists (select 1 from public.requests r where r.id = p_request and r.requester_id = p_user);
  end if;
  if not v_mail then return; end if;

  select coalesce(up.locale, 'vi') as locale, coalesce(up.email_notifications, true) as email_on
    into v_pref from (select 1) x left join public.user_preferences up on up.user_id = p_user;
  if v_pref.email_on then
    insert into public.email_outbox(recipient_user_id, recipient_email, locale, event_type, request_id, payload, idempotency_key)
    values (p_user, v_prof.email, v_pref.locale, p_event, p_request, v_payload, p_key || ':' || p_user::text)
    on conflict (idempotency_key) do nothing;
  end if;
end $$;
