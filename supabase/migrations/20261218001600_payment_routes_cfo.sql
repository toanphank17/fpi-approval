-- Payment approval routes per Tom's table (2026-12-18):
--   S: Requester → Factory accountant → Factory manager → FPI Director → CFO (hidden in print) → payment → FPI post-review (FC)
--   (purchase route S also gets the CFO step after the FPI Director, hidden in print)
--   A: Requester → Factory accountant → Factory manager → payment → FPI post-review (FC)
--   B: Requester → Factory accountant → Factory manager → FPI check (FC) → Đại Phát Director
-- Emails to FPI Director / FPI check / FPI post-review are copied (CC) to holders of the fpi_cc role.
-- After the final step (S: CFO, B: ĐP Director, A: FC post-review) the requester and everyone who acted earlier are notified.

-- 1) Roles -------------------------------------------------------------------
-- an earlier draft of this script named the step CEO: rename that role if it was created
update public.roles set code = 'cfo', name_vi = 'Giám đốc tài chính (CFO)', name_en = 'CFO'
  where code = 'ceo' and not exists (select 1 from public.roles where code = 'cfo');

insert into public.roles(code, name_vi, name_en, is_administrative) values
  ('cfo', 'Giám đốc tài chính (CFO)', 'CFO', false),
  ('fpi_cc', 'Nhận CC email FPI', 'FPI email CC', false)
on conflict (code) do nothing;

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id from (values
  ('cfo', array['request.create','request.view_all','request.comment','request.export']),
  ('fpi_cc', array['request.create','request.view_all','request.comment'])
) m(role_code, perms)
join public.roles r on r.code = m.role_code
join public.permissions p on p.code = any(m.perms)
on conflict do nothing;

-- 2) Stages can be hidden on the printed form ------------------------------
alter table public.workflow_stages add column if not exists hide_in_print boolean not null default false;

-- 3) New PAY_S and PR_S versions with a CFO approval step after the FPI Director
do $$
declare
  v_code text; v_tpl uuid; src public.workflow_versions; v_new uuid; s record; v_map jsonb; v_sid uuid;
  v_ceo_role uuid; v_ceo uuid; v_sub uuid; v_has boolean;
begin
  foreach v_code in array array['PAY_S', 'PR_S'] loop
  v_map := '{}'::jsonb; v_has := false;
  select id into v_ceo_role from public.roles where code = 'cfo';
  select id into v_tpl from public.workflow_templates where code = v_code;
  if v_tpl is null then continue; end if;
  select * into src from public.workflow_versions where template_id = v_tpl and status = 'active';
  if not found then continue; end if;
  if exists (select 1 from public.workflow_stages where version_id = src.id and stage_key = 'cfo') then continue; end if;
  delete from public.workflow_transitions t using public.workflow_versions v
    where t.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_field_permissions fp using public.workflow_stages st, public.workflow_versions v
    where fp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stage_permissions sp using public.workflow_stages st, public.workflow_versions v
    where sp.stage_id = st.id and st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_stages st using public.workflow_versions v
    where st.version_id = v.id and v.template_id = v_tpl and v.status = 'draft';
  delete from public.workflow_versions where template_id = v_tpl and status = 'draft';

  insert into public.workflow_versions(template_id, version_no, status, post_review_enabled, post_review_role_id, notes)
  values (v_tpl, (select max(version_no) + 1 from public.workflow_versions where template_id = v_tpl), 'draft',
          src.post_review_enabled, src.post_review_role_id, 'Add CFO approval after FPI Director (v' || src.version_no || ' + CFO)')
  returning id into v_new;

  for s in select * from public.workflow_stages where version_id = src.id order by seq loop
    insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, is_enabled, assignment_type, assignee_role_id,
      assignee_user_id, assignment_company, allowed_actions, sla_hours, notify_on_assign, completion_rule, hide_in_print)
    values (v_new, case when s.stage_key = 'ceo' then 'cfo' else s.stage_key end, s.seq,
      case when s.stage_key = 'ceo' then 'CFO phê duyệt' else s.name_vi end, case when s.stage_key = 'ceo' then 'CFO approval' else s.name_en end,
      s.stage_kind, s.is_enabled, s.assignment_type, case when s.stage_key = 'ceo' then v_ceo_role else s.assignee_role_id end,
      s.assignee_user_id, s.assignment_company, s.allowed_actions, s.sla_hours, s.notify_on_assign, s.completion_rule,
      s.hide_in_print or s.stage_key = 'ceo')
    returning id into v_sid;
    if s.stage_key = 'ceo' then v_has := true; end if;
    v_map := v_map || jsonb_build_object(s.id::text, v_sid);
    if s.stage_kind = 'submission' then v_sub := v_sid; end if;
    insert into public.workflow_stage_permissions(stage_id, party, permission)
      select v_sid, party, permission from public.workflow_stage_permissions where stage_id = s.id;
    insert into public.workflow_field_permissions(stage_id, party, field_key)
      select v_sid, party, field_key from public.workflow_field_permissions where stage_id = s.id;
  end loop;
  insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default)
  select v_new, (v_map->>t.from_stage_id::text)::uuid, t.action, (v_map->>t.to_stage_id::text)::uuid, t.is_default
  from public.workflow_transitions t where t.version_id = src.id;

  if not v_has then
  insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, assignment_type, assignee_role_id,
    assignment_company, allowed_actions, sla_hours, hide_in_print)
  values (v_new, 'cfo', (select max(seq) + 10 from public.workflow_stages where version_id = v_new),
    'CFO phê duyệt', 'CFO approval', 'approval', 'role', v_ceo_role, 'parent',
    array['approve','return','reject','comment'], 24, true)
  returning id into v_ceo;
  insert into public.workflow_stage_permissions(stage_id, party, permission)
  select v_ceo, 'assignee', p from unnest(array['approve','return','reject','comment','download']) p;
  insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default) values
    (v_new, v_ceo, 'return', v_sub, true),
    (v_new, v_ceo, 'reject', null, true);
  end if;

  -- publish: in-flight requests keep the version they started on
  update public.workflow_versions set status = 'retired' where template_id = v_tpl and status = 'active';
  update public.workflow_versions set status = 'active', published_at = now() where id = v_new;
  end loop;
end $$;

-- 4) CC copies for FPI Director / FPI check / FPI post-review emails --------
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
  if v_code in ('fpi_director', 'fpi_team') and p_event in ('approval_required', 'post_review_required', 'overdue_approval') then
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

-- 5) Final notices to the requester and everyone who acted earlier ----------
create or replace function app.notify_prior_actors(p_request uuid, p_instance uuid, p_event text, p_key text, p_skip uuid, p_include_requester boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare u uuid; v_requester uuid;
begin
  select requester_id into v_requester from public.requests where id = p_request;
  for u in
    select distinct x.uid from (
      select t.completed_by as uid from public.approval_tasks t
        where t.instance_id = p_instance and t.status = 'approved' and t.is_valid and t.completed_by is not null
      union select v_requester where p_include_requester
    ) x
    where x.uid is not null and (p_skip is null or x.uid <> p_skip)
      and (p_include_requester or x.uid <> v_requester)
  loop
    perform app.notify(u, p_request, p_event, p_key);
  end loop;
end $$;

create or replace function app.trg_request_final_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  select wt.code into v_code from public.workflow_instances wi
    join public.workflow_versions wv on wv.id = wi.workflow_version_id
    join public.workflow_templates wt on wt.id = wv.template_id
    where wi.id = new.active_instance_id;
  -- route A finishes at the FPI post-review, handled by the post_reviews trigger
  if v_code is distinct from 'PAY_A' then
    -- the requester already gets 'fully_approved' from the engine
    perform app.notify_prior_actors(new.id, new.active_instance_id, 'fully_approved',
      'fully_approved:' || new.active_instance_id::text, auth.uid(), false);
  end if;
  return null;
end $$;

drop trigger if exists trg_request_final_notice on public.requests;
create trigger trg_request_final_notice after update of status on public.requests
  for each row when (new.status = 'approved' and old.status is distinct from 'approved')
  execute function app.trg_request_final_notice();

create or replace function app.trg_post_review_done() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- on an exception the requester already receives 'post_review_exception'
  perform app.notify_prior_actors(new.request_id, new.instance_id, 'post_review_completed',
    'post_review_completed:' || new.id::text, new.reviewed_by, new.status = 'ok');
  return null;
end $$;

drop trigger if exists trg_post_review_done on public.post_reviews;
create trigger trg_post_review_done after update of status on public.post_reviews
  for each row when (old.status = 'pending' and new.status <> 'pending')
  execute function app.trg_post_review_done();

