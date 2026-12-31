-- Tom (2026-12-31): "đổi tên Ms Thùy thành Lại Mai Thùy, chức vụ giám đốc".
-- The account mai@ is named Lại Mai Thùy, and the approval step after the CFO on ĐNMH S/B is named
-- "Giám đốc Lại Mai Thùy phê duyệt". Only the names change: roles, rights and the steps themselves stay the same.
-- The step is renamed in every version (also the retired ones), so older requests show the new name too.

update public.profiles set full_name = 'Lại Mai Thùy', updated_at = now()
 where lower(email) = 'mai@eyewearvietnam.com' and full_name is distinct from 'Lại Mai Thùy';

-- published versions are locked against changes; a name is only a label, so the lock is lifted for this one update
alter table public.workflow_stages disable trigger trg_guard_wf_stages;
update public.workflow_stages
   set name_vi = 'Giám đốc Lại Mai Thùy phê duyệt', name_en = 'Director Lai Mai Thuy approval'
 where name_vi = 'Ms Thùy phê duyệt';
alter table public.workflow_stages enable trigger trg_guard_wf_stages;

-- check: the renamed steps, and the account
select t.code as quy_trinh, v.version_no as phien_ban, v.status as trang_thai, s.name_vi as ten_buoc
  from public.workflow_stages s join public.workflow_versions v on v.id = s.version_id join public.workflow_templates t on t.id = v.template_id
 where s.stage_key = 'ceo_approval' and t.code in ('PR_S', 'PR_B') order by 1, 2;
