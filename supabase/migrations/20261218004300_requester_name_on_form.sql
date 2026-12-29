-- The requester name printed on the form can be typed by the requester (Tom, 2026-12-29).
-- The account that created the request stays the owner for rights, notices, email and history.
alter table public.requests add column if not exists requester_name text;
alter table public.requests drop constraint if exists requests_requester_name_len;
alter table public.requests add constraint requests_requester_name_len check (requester_name is null or char_length(requester_name) <= 120);

create or replace function public.set_requester_name(p_request uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_name text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
  v_account text;
begin
  select * into r from public.requests where id = p_request for update;
  if not found then perform app.err('NOT_FOUND'); end if;
  if r.requester_id <> v_uid then perform app.err('NOT_AUTHORIZED'); end if;
  if r.status not in ('draft', 'returned') then perform app.err('REQUEST_NOT_EDITABLE'); end if;
  if char_length(coalesce(v_name, '')) > 120 then perform app.err('VALIDATION_FAILED', 'requester_name'); end if;
  select full_name into v_account from public.profiles where id = r.requester_id;
  if v_name = v_account then v_name := null; end if;  -- same as the account: nothing to store
  if v_name is not distinct from r.requester_name then return; end if;
  update public.requests set requester_name = v_name where id = p_request;
  perform app.audit('request.requester_name_set', 'request', p_request, p_request, r.current_revision, null,
    jsonb_build_object('requester_name', r.requester_name), jsonb_build_object('requester_name', v_name));
end $$;

revoke all on function public.set_requester_name(uuid, text) from public, anon;
grant execute on function public.set_requester_name(uuid, text) to authenticated;
