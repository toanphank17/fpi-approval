-- Tom (2026-12-25, part 2):
--  * ĐNTT S: the CFO and Ms Thùy no longer approve; they (and Mr Lu, CEO) are only notified once the request is
--    fully approved. ĐNTT S = Requester → Factory accountant → Factory manager → FPI duyệt → [FC check on paper].
--  * On ĐNTT the Ms Thùy step is named "Giám đốc Đại Phát duyệt" (as on the paper form).
--  * No FPI CC copy at the "FPI duyệt" step any more.
--  * The weekly CFO summary moves to Friday (application code).
-- Requests already in progress finish on the version they started on.

create or replace function app.tmp_drop_steps(p_code text, p_roles text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tpl uuid; src public.workflow_versions; v_new uuid; v_sub uuid; v_sid uuid; s public.workflow_stages; v_seq int := 0;
begin
  select id into v_tpl from public.workflow_templates where code = p_code;
  if v_tpl is null then return; end if;
  select * into src from public.workflow_versions where template_id = v_tpl and status = 'active';
  if not found then return; end if;
  if not exists (select 1 from public.workflow_stages st join public.roles r on r.id = st.assignee_role_id
                  where st.version_id = src.id and st.is_enabled and r.code = any(p_roles)) then return; end if;   -- already applied

  delete from public.workflow_transitions t using public.workflow_versions v where t.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_field_permissions fp using public.workflow_stages st, public.workflow_versions v
    where fp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stage_permissions sp using public.workflow_stages st, public.workflow_versions v
    where sp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stages st using public.workflow_versions v where st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_versions where template_id = v_tpl and status = 'draft';

  insert into public.workflow_versions(template_id, version_no, status, post_review_enabled, post_review_role_id, notes)
  values (v_tpl, (select max(version_no) + 1 from public.workflow_versions where template_id = v_tpl), 'draft',
          src.post_review_enabled, src.post_review_role_id, 'DP routes 2026-12-25 (CFO and Ms Thùy notified only)')
  returning id into v_new;

  for s in select st.* from public.workflow_stages st left join public.roles r on r.id = st.assignee_role_id
            where st.version_id = src.id and st.is_enabled and (r.code is null or not (r.code = any(p_roles))) order by st.seq loop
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
  end loop;

  update public.workflow_versions set status = 'retired' where template_id = v_tpl and status = 'active';
  update public.workflow_versions set status = 'active', published_at = now() where id = v_new;
end $$;

select app.tmp_drop_steps('PAY_S', array['cfo', 'ceo_approver']);
drop function app.tmp_drop_steps(text, text[]);

-- Label-only update of published versions (no step, order, role or permission change).
alter table public.workflow_stages disable trigger trg_guard_wf_stages;
update public.workflow_stages st set name_vi = 'Giám đốc Đại Phát duyệt', name_en = 'Đại Phát Director approval'
  from public.workflow_versions v join public.workflow_templates t on t.id = v.template_id
 where st.version_id = v.id and t.request_type = 'payment' and st.stage_key = 'ceo_approval';
alter table public.workflow_stages enable trigger trg_guard_wf_stages;

-- FPI CC copies: only for the CEO role now (none at the "FPI duyệt" step).
create or replace function app.notify_role(p_role uuid, p_company uuid, p_request uuid, p_event text, p_key text, p_stage uuid default null, p_exclude uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare u uuid; v_code text;
begin
  for u in
    select distinct ur.user_id from public.user_roles ur join public.profiles p on p.id = ur.user_id and p.is_active
    where ur.role_id = p_role and ur.is_active and (ur.company_id is null or ur.company_id = p_company)
      and (p_exclude is null or ur.user_id <> p_exclude)
  loop
    perform app.notify(u, p_request, p_event, p_key, p_stage);
  end loop;
  select code into v_code from public.roles where id = p_role;
  if v_code = 'fpi_director' and p_event in ('approval_required', 'post_review_required', 'overdue_approval') then
    for u in
      select distinct ur.user_id from public.user_roles ur join public.profiles p on p.id = ur.user_id and p.is_active
      join public.roles r on r.id = ur.role_id and r.code = 'fpi_cc'
      where ur.is_active and (p_exclude is null or ur.user_id <> p_exclude)
        and not app.user_has_role(ur.user_id, p_role, p_company)
    loop
      perform app.notify(u, p_request, p_event, p_key, p_stage, jsonb_build_object('cc', true));
    end loop;
  end if;
end $$;

-- Final notices: requester and earlier approvers; the CEO after a CFO route; on ĐNTT S (no CFO step) the CFO and
-- the CEO (Ms Thùy, Mr Lu) are notified instead of approving.
create or replace function app.trg_request_final_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_code text; v_post boolean; v_cfo boolean; v_parent uuid; v_inform_cfo boolean;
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
  return null;
end $$;
