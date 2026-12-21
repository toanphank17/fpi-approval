-- Tom (2026-12-21): files stay in the system for a week, then are kept on the Google Drive of tom@eyewearvietnam.com.
-- Only the attached files move (they are what takes space). The request itself, its approval history and audit
-- trail stay in the system, so search, reports, PDF printing and QR verification keep working. The week counts
-- from when the request is finished (completed or rejected), not from when it was created.

insert into public.system_settings(key, value, description) values
  ('archive_after_days', '7', 'Days after a request is completed/rejected before its files move to Google Drive'),
  ('archive_drive_account', '"tom@eyewearvietnam.com"', 'Google account whose Drive keeps archived files')
on conflict (key) do nothing;

-- The connected Google account (one row). Holds an OAuth refresh token: service role only, never readable by users.
create table if not exists public.drive_connection (
  id int primary key default 1 check (id = 1),
  account_email text not null,
  refresh_token text not null,
  root_folder_id text,
  connected_at timestamptz not null default now(),
  connected_by uuid references public.profiles(id),
  last_run_at timestamptz,
  last_run_note text
);
alter table public.drive_connection enable row level security;
revoke all on public.drive_connection from anon, authenticated;

create table if not exists public.request_archives (
  request_id uuid primary key references public.requests(id) on delete cascade,
  drive_folder_id text not null,
  file_count int not null default 0,
  archived_at timestamptz not null default now()
);
alter table public.request_archives enable row level security;
revoke all on public.request_archives from anon;
grant select on public.request_archives to authenticated;
drop policy if exists request_archives_read on public.request_archives;
create policy request_archives_read on public.request_archives for select to authenticated using (app.can_view_request(request_id));

create table if not exists public.document_archives (
  version_id uuid primary key references public.document_versions(id) on delete cascade,
  request_id uuid not null references public.requests(id) on delete cascade,
  drive_file_id text not null,
  archived_at timestamptz not null default now()
);
create index if not exists document_archives_request_idx on public.document_archives(request_id);
alter table public.document_archives enable row level security;
revoke all on public.document_archives from anon;
grant select on public.document_archives to authenticated;
drop policy if exists document_archives_read on public.document_archives;
create policy document_archives_read on public.document_archives for select to authenticated using (app.can_view_request(request_id));

-- Requests whose files are due to move: finished more than archive_after_days ago and still holding files here.
create or replace function public.archive_candidates(p_limit int)
returns table(request_id uuid, request_no text, finished_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, r.request_no, coalesce(r.completed_at, r.rejected_at)
  from public.requests r
  where r.status in ('completed', 'rejected')
    and coalesce(r.completed_at, r.rejected_at) < now() - make_interval(days => app.setting_numeric('archive_after_days', 7)::int)
    and exists (select 1 from public.document_versions v
                 where v.request_id = r.id and v.status in ('active', 'superseded')
                   and not exists (select 1 from public.document_archives a where a.version_id = v.id))
  order by 3
  limit greatest(1, least(p_limit, 200))
$$;
revoke all on function public.archive_candidates(int) from public, anon, authenticated;
grant execute on function public.archive_candidates(int) to service_role;

-- Overview for the admin page (counts only).
create or replace function public.archive_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.has_permission('admin.settings') then perform app.err('NOT_AUTHORIZED'); end if;
  return jsonb_build_object(
    'connected', (select jsonb_build_object('email', account_email, 'connected_at', connected_at, 'last_run_at', last_run_at, 'last_run_note', last_run_note) from public.drive_connection),
    'archived_requests', (select count(*) from public.request_archives),
    'archived_files', (select count(*) from public.document_archives),
    'due_now', (select count(*) from public.archive_candidates(200)),
    'after_days', app.setting_numeric('archive_after_days', 7),
    'account', (select value #>> '{}' from public.system_settings where key = 'archive_drive_account'));
end $$;
revoke all on function public.archive_overview() from public, anon;
grant execute on function public.archive_overview() to authenticated;
