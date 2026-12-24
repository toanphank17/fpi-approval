-- Tom (2026-12-24 15:47): purchase route B also gets the FPI (FC) approval before the CFO.
--   PR B: Requester → Factory manager → FPI (FC) → CFO (hidden in print) → notice to CEO → [FC check on paper]
-- Needs 20261218002800 (quy_trinh_moi_ceo.sql) first.

create or replace function app.tmp_publish_route(p_code text, p_steps text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tpl uuid; src public.workflow_versions; v_new uuid; v_sub uuid; v_sid uuid; v_seq int := 0; k text;
        s public.workflow_stages; v_role uuid;
begin
  select id into v_tpl from public.workflow_templates where code = p_code;
  if v_tpl is null then return; end if;
  select * into src from public.workflow_versions where template_id = v_tpl and status = 'active';
  if not found then return; end if;
  if src.notes like 'DP routes 2026-12-24 v2%' then return; end if;   -- already applied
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
          'DP routes 2026-12-24 v2 (FC approval before CFO)')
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

select app.tmp_publish_route('PR_B', array['factory_manager', 'fc', 'cfo']);
drop function app.tmp_publish_route(text, text[]);
