-- Tom (2026-12-25): the approval after the CFO ("Ms Thùy phê duyệt" on ĐNMH S/B, "Giám đốc Đại Phát duyệt" on ĐNTT A/B)
-- is done by whoever holds the "Giám đốc Đại Phát" role, in the request's company, not by a role of its own.
-- Only the assignee of this one step changes, so the active versions are patched in place (as for label changes).
alter table public.workflow_stages disable trigger trg_guard_wf_stages;
update public.workflow_stages s
   set assignee_role_id = (select id from public.roles where code = 'dp_director'),
       assignment_company = 'request'
  from public.workflow_versions v
 where v.id = s.version_id and v.status = 'active'
   and s.stage_key = 'ceo_approval';
alter table public.workflow_stages enable trigger trg_guard_wf_stages;

-- requests already waiting on this step move to the new role too
update public.approval_tasks t
   set assignee_role_id = (select id from public.roles where code = 'dp_director'),
       assignee_company_id = r.company_id
  from public.workflow_stages s, public.requests r
 where s.id = t.stage_id and s.stage_key = 'ceo_approval'
   and r.id = t.request_id and t.status = 'pending';
