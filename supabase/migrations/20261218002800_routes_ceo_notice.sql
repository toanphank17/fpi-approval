-- Tom (2026-12-24): new approval routes. The final FC check is done on the paper copy, so it is shown on the
-- diagram and the form only (no post-review in the system). The CEO (Mrs Thùy, Mr Lu = role fpi_director) is
-- only notified, never asked to approve.
--   PR  S: Requester → Factory manager → FPI (FC) → CFO (hidden in print) → notice to CEO → [FC check on paper]
--   PR  A: Requester → Factory manager → [FC check on paper]                 (+ weekly summary to the CFO)
--   PR  B: Requester → Factory manager → CFO (hidden in print) → notice to CEO → [FC check on paper] (+ weekly summary)
--   PAY S/A/B: Requester → Factory accountant → Factory manager → FPI (FC) → CFO (hidden in print) → notice to CEO → [FC check on paper]
-- Payment requests keep their first part up to the factory manager (factory accountant check included); the
-- payment step is left out (Tom's new flow does not list it).
-- Requests already in progress finish on the version they started on.

update public.roles set name_vi = 'CEO', name_en = 'CEO' where code = 'fpi_director';

create or replace function app.tmp_publish_route(p_code text, p_steps text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tpl uuid; src public.workflow_versions; v_new uuid; v_sub uuid; v_sid uuid; v_seq int := 0; k text;
        s public.workflow_stages; v_role uuid;
begin
  select id into v_tpl from public.workflow_templates where code = p_code;
  if v_tpl is null then return; end if;
  select * into src from public.workflow_versions where template_id = v_tpl and status = 'active';
  if not found then return; end if;
  if src.notes like 'DP routes 2026-12-24%' then return; end if;   -- already applied
  -- drop leftover drafts of this template
  delete from public.workflow_transitions t using public.workflow_versions v where t.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_field_permissions fp using public.workflow_stages st, public.workflow_versions v
    where fp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stage_permissions sp using public.workflow_stages st, public.workflow_versions v
    where sp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stages st using public.workflow_versions v where st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_versions where template_id = v_tpl and status = 'draft';

  insert into public.workflow_versions(template_id, version_no, status, post_review_enabled, post_review_role_id, notes)
  values (v_tpl, (select max(version_no) + 1 from public.workflow_versions where template_id = v_tpl), 'draft', false, null,
          'DP routes 2026-12-24 (FC check on paper, CEO notified)')
  returning id into v_new;

  -- submission stage: copied as is, with its permissions
  select * into s from public.workflow_stages where version_id = src.id and stage_kind = 'submission';
  insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, is_enabled, assignment_type, assignee_role_id,
    assignee_user_id, assignment_company, allowed_actions, sla_hours, notify_on_assign, completion_rule, hide_in_print)
  values (v_new, s.stage_key, 0, s.name_vi, s.name_en, s.stage_kind, true, s.assignment_type, s.assignee_role_id,
    s.assignee_user_id, s.assignment_company, s.allowed_actions, s.sla_hours, s.notify_on_assign, s.completion_rule, false)
  returning id into v_sub;
  insert into public.workflow_stage_permissions(stage_id, party, permission) select v_sub, party, permission from public.workflow_stage_permissions where stage_id = s.id;
  insert into public.workflow_field_permissions(stage_id, party, field_key) select v_sub, party, field_key from public.workflow_field_permissions where stage_id = s.id;

  foreach k in array p_steps loop
    v_seq := v_seq + 10;
    if k = 'accountant' then
      -- copied as configured today (role, documents, permissions)
      select * into s from public.workflow_stages where version_id = src.id and stage_key = 'accountant_verification';
      insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, is_enabled, assignment_type, assignee_role_id,
        assignee_user_id, assignment_company, allowed_actions, sla_hours, notify_on_assign, completion_rule, hide_in_print)
      values (v_new, s.stage_key, v_seq, s.name_vi, s.name_en, s.stage_kind, true, s.assignment_type, s.assignee_role_id,
        s.assignee_user_id, s.assignment_company, s.allowed_actions, s.sla_hours, s.notify_on_assign, s.completion_rule, s.hide_in_print)
      returning id into v_sid;
      insert into public.workflow_stage_permissions(stage_id, party, permission) select v_sid, party, permission from public.workflow_stage_permissions where stage_id = s.id;
      insert into public.workflow_field_permissions(stage_id, party, field_key) select v_sid, party, field_key from public.workflow_field_permissions where stage_id = s.id;
      insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default) values
        (v_new, v_sid, 'return', v_sub, true), (v_new, v_sid, 'reject', null, true);
      continue;
    end if;
    select id into v_role from public.roles where code = case k when 'factory_manager' then 'factory_manager' when 'fc' then 'fpi_team' when 'cfo' then 'cfo' end;
    insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, assignment_type, assignee_role_id,
      assignment_company, allowed_actions, sla_hours, hide_in_print)
    values (v_new, case k when 'fc' then 'fc_approval' else k end, v_seq,
      case k when 'factory_manager' then 'Giám đốc nhà máy phê duyệt' when 'fc' then 'FPI (FC) duyệt' else 'CFO phê duyệt' end,
      case k when 'factory_manager' then 'Factory manager approval' when 'fc' then 'FPI (FC) approval' else 'CFO approval' end,
      'approval', 'role', v_role, case k when 'factory_manager' then 'request' else 'parent' end,
      array['approve','return','reject','comment'], 24, k = 'cfo')
    returning id into v_sid;
    insert into public.workflow_stage_permissions(stage_id, party, permission)
      select v_sid, 'assignee', p from unnest(array['approve','return','reject','comment','download']) p;
    insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default) values
      (v_new, v_sid, 'return', v_sub, true), (v_new, v_sid, 'reject', null, true);
  end loop;

  update public.workflow_versions set status = 'retired' where template_id = v_tpl and status = 'active';
  update public.workflow_versions set status = 'active', published_at = now() where id = v_new;
end $$;

select app.tmp_publish_route('PR_S',  array['factory_manager', 'fc', 'cfo']);
select app.tmp_publish_route('PR_A',  array['factory_manager']);
select app.tmp_publish_route('PR_B',  array['factory_manager', 'cfo']);
select app.tmp_publish_route('PAY_S', array['accountant', 'factory_manager', 'fc', 'cfo']);
select app.tmp_publish_route('PAY_A', array['accountant', 'factory_manager', 'fc', 'cfo']);
select app.tmp_publish_route('PAY_B', array['accountant', 'factory_manager', 'fc', 'cfo']);
drop function app.tmp_publish_route(text, text[]);

-- Final notices: requester and earlier approvers on every route (routes that still end with an in-system FC
-- post-review keep sending it when the review is done), plus an information copy to the CEO after the CFO.
create or replace function app.trg_request_final_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_code text; v_post boolean; v_cfo boolean; v_ceo uuid; v_parent uuid;
begin
  select wt.code, wv.post_review_enabled,
         exists (select 1 from public.workflow_stages s join public.roles r on r.id = s.assignee_role_id
                  where s.version_id = wv.id and s.is_enabled and r.code = 'cfo')
    into v_code, v_post, v_cfo
    from public.workflow_instances wi
    join public.workflow_versions wv on wv.id = wi.workflow_version_id
    join public.workflow_templates wt on wt.id = wv.template_id
   where wi.id = new.active_instance_id;
  if not (coalesce(v_post, false) and v_code in ('PAY_A', 'PR_A', 'PR_S')) then
    perform app.notify_prior_actors(new.id, new.active_instance_id, 'fully_approved',
      'fully_approved:' || new.active_instance_id::text, auth.uid(), false);
  end if;
  if v_cfo and not coalesce(v_post, false) then
    select id into v_ceo from public.roles where code = 'fpi_director';
    select coalesce(parent_company_id, id) into v_parent from public.companies where id = new.company_id;
    perform app.notify_role(v_ceo, v_parent, new.id, 'ceo_notice', 'ceo_notice:' || new.active_instance_id::text, null, auth.uid());
  end if;
  return null;
end $$;
