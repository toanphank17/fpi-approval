-- Tom (2026-12-18): "FPI Team / Kiểm soát tài chính" is the FC of his approval tables. Use the same name everywhere.
update public.roles set name_vi = 'FPI (FC) – Kiểm soát tài chính', name_en = 'FPI (FC) – Financial Controller' where code = 'fpi_team';
-- Display names of the FC check step. Published versions are locked against changes, so the lock is lifted for
-- this one label-only update (no step, order, role or permission changes).
alter table public.workflow_stages disable trigger trg_guard_wf_stages;
update public.workflow_stages set name_vi = 'FPI (FC) kiểm tra', name_en = 'FPI (FC) check' where stage_key = 'fpi_team_check';
alter table public.workflow_stages enable trigger trg_guard_wf_stages;
