-- Tom (2026-12-28): the archive goes to the Drive of accounting@eyewearvietnam.com instead of tom@,
-- and runs once every 2 weeks (a round continues on the following days until nothing is left to move).
update public.system_settings set value = '"accounting@eyewearvietnam.com"',
       description = 'Google account whose Drive keeps archived files'
 where key = 'archive_drive_account';
insert into public.system_settings(key, value, description) values
  ('archive_every_days', '14', 'Days between two archive rounds to Google Drive')
on conflict (key) do nothing;

alter table public.drive_connection add column if not exists round_started_at timestamptz;
alter table public.drive_connection add column if not exists round_open boolean not null default false;

-- a Drive connected with another account no longer matches: it must be connected again with accounting@
delete from public.drive_connection where lower(account_email) <> 'accounting@eyewearvietnam.com';

create or replace function public.archive_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.has_permission('admin.settings') then perform app.err('NOT_AUTHORIZED'); end if;
  return jsonb_build_object(
    'connected', (select jsonb_build_object('email', account_email, 'connected_at', connected_at, 'last_run_at', last_run_at,
                  'last_run_note', last_run_note, 'round_started_at', round_started_at, 'round_open', round_open) from public.drive_connection),
    'archived_requests', (select count(*) from public.request_archives),
    'archived_files', (select count(*) from public.document_archives),
    'due_now', (select count(*) from public.archive_candidates(200)),
    'after_days', app.setting_numeric('archive_after_days', 7),
    'every_days', app.setting_numeric('archive_every_days', 14),
    'account', (select value #>> '{}' from public.system_settings where key = 'archive_drive_account'));
end $$;

-- Tom (2026-12-28): the archive keeps the ĐNMH / ĐNTT forms (PDF) too, with their attachments. Layout on Drive:
-- <root>/<YYYY-MM of the ĐNMH>/<ĐNMH no>/ holds the ĐNMH and every ĐNTT linked to it; an ĐNTT without a linked
-- ĐNMH gets its own folder under its own number and month.
alter table public.request_archives add column if not exists form_file_id text;

drop function if exists public.archive_candidates(int);
create function public.archive_candidates(p_limit int)
returns table(request_id uuid, request_no text, finished_at timestamptz, group_no text, group_date date)
language sql stable security definer set search_path = '' as $$
  select r.id, r.request_no, coalesce(r.completed_at, r.rejected_at),
         coalesce(g.request_no, r.request_no), coalesce(g.request_date, r.request_date)
  from public.requests r
  left join public.payment_requests p on p.request_id = r.id
  left join public.requests g on g.id = p.related_purchase_request_id
  where r.status in ('completed', 'rejected')
    and coalesce(r.completed_at, r.rejected_at) < now() - make_interval(days => app.setting_numeric('archive_after_days', 7)::int)
    and (exists (select 1 from public.document_versions v
                  where v.request_id = r.id and v.status in ('active', 'superseded')
                    and not exists (select 1 from public.document_archives a where a.version_id = v.id))
         or not exists (select 1 from public.request_archives ra where ra.request_id = r.id and ra.form_file_id is not null))
  order by 3
  limit greatest(1, least(p_limit, 200))
$$;
revoke all on function public.archive_candidates(int) from public, anon, authenticated;
grant execute on function public.archive_candidates(int) to service_role;
