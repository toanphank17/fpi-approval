-- Accounts an administrator creates directly (with an initial password, already confirmed) are not "new sign-ups":
-- do not notify administrators about them. app_metadata can only be set with the service role.
create or replace function app.handle_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text; v_admin uuid; v_confirmed boolean;
begin
  v_name := coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1));
  if tg_op = 'INSERT' then
    insert into public.profiles(id, email, full_name) values (new.id, lower(new.email), left(v_name, 200))
    on conflict (id) do nothing;
    insert into public.user_preferences(user_id) values (new.id) on conflict do nothing;
  end if;

  -- notify administrators once, when a self-registered address is verified (not for invitations or admin-created accounts)
  v_confirmed := new.email_confirmed_at is not null
                 and (tg_op = 'INSERT' or old.email_confirmed_at is null);
  if v_confirmed and new.invited_at is null
     and coalesce(new.raw_app_meta_data->>'created_by_admin', '') <> 'true'
     and coalesce(current_setting('app.seeding', true), '') <> 'on' then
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
