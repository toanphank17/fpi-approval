-- Self-registration: anyone may sign up with their e-mail (verified by Supabase Auth), but a new account has no
-- role and therefore no access until a user administrator grants one. Administrators are told about each new
-- verified sign-up in-app and by e-mail.

-- Every auth user gets a profile (no roles). Invited users and seed data upsert the same row.
create or replace function app.handle_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_name text; v_admin uuid; v_confirmed boolean;
begin
  v_name := coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1));
  if tg_op = 'INSERT' then
    insert into public.profiles(id, email, full_name) values (new.id, lower(new.email), left(v_name, 200))
    on conflict (id) do nothing;
    insert into public.user_preferences(user_id) values (new.id) on conflict do nothing;
  end if;

  -- notify administrators once, when a self-registered address is verified (not for invitations)
  v_confirmed := new.email_confirmed_at is not null
                 and (tg_op = 'INSERT' or old.email_confirmed_at is null);
  if v_confirmed and new.invited_at is null and coalesce(current_setting('app.seeding', true), '') <> 'on' then
    for v_admin in
      select distinct ur.user_id from public.user_roles ur
      join public.role_permissions rp on rp.role_id = ur.role_id
      join public.permissions pm on pm.id = rp.permission_id and pm.code = 'admin.users'
      join public.profiles pr on pr.id = ur.user_id and pr.is_active
      where ur.is_active and ur.user_id <> new.id
    loop
      insert into public.notifications(user_id, event_type, params)
      values (v_admin, 'user_registered', jsonb_build_object('full_name', v_name, 'email', lower(new.email),
              'path', '/admin/users?q=' || lower(new.email)));
      insert into public.email_outbox(recipient_user_id, recipient_email, locale, event_type, payload, idempotency_key)
      select v_admin, p.email, coalesce(up.locale, 'vi'), 'user_registered',
             jsonb_build_object('full_name', v_name, 'email', lower(new.email), 'path', '/admin/users?q=' || lower(new.email),
                                'is_demo_recipient', p.is_demo),
             'user_registered:' || new.id::text || ':' || v_admin::text
      from public.profiles p left join public.user_preferences up on up.user_id = p.id where p.id = v_admin
      on conflict (idempotency_key) do nothing;
    end loop;
  end if;
  return new;
end $$;

drop trigger if exists trg_auth_user_profile on auth.users;
create trigger trg_auth_user_profile after insert or update of email_confirmed_at on auth.users
  for each row execute function app.handle_auth_user();

-- Profiles created by the trigger above must not block the administrator's invite flow
create or replace function public.admin_create_profile(p_user uuid, p_email text, p_full_name text, p_employee_code text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_perm('admin.users');
  if not exists (select 1 from auth.users where id = p_user) then perform app.err('NOT_FOUND'); end if;
  insert into public.profiles(id, email, full_name, employee_code)
  values (p_user, lower(btrim(p_email)), btrim(p_full_name), nullif(btrim(p_employee_code),''))
  on conflict (id) do update set full_name = excluded.full_name, employee_code = coalesce(excluded.employee_code, public.profiles.employee_code);
  insert into public.user_preferences(user_id) values (p_user) on conflict do nothing;
end $$;

-- Users whose account has no active role yet (the "awaiting access" list for administrators)
create or replace function public.pending_users()
returns table(id uuid, email text, full_name text, created_at timestamptz, email_confirmed boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.email, p.full_name, p.created_at, (u.email_confirmed_at is not null)
  from public.profiles p join auth.users u on u.id = p.id
  where app.has_permission('admin.users') and p.is_active
    and not exists (select 1 from public.user_roles ur where ur.user_id = p.id and ur.is_active)
  order by p.created_at desc
$$;
revoke all on function public.pending_users() from public, anon;
grant execute on function public.pending_users() to authenticated;
