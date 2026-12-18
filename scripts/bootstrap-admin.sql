-- One-time bootstrap of the first super administrator in a new (production) project.
-- 1) Invite the person from Supabase Dashboard → Authentication → Users → "Invite user".
-- 2) Replace the e-mail and name below, then run this in the SQL editor (runs as the database owner).
-- After this, manage every other user from the application (Admin → Users & roles).
do $$
declare
  v_email text := 'admin@example.com';      -- <- change
  v_name  text := 'System Administrator';   -- <- change
  v_uid uuid;
begin
  select id into v_uid from auth.users where email = v_email;
  if v_uid is null then raise exception 'Invite % in Supabase Auth first', v_email; end if;
  insert into public.profiles(id, email, full_name) values (v_uid, v_email, v_name) on conflict (id) do nothing;
  insert into public.company_memberships(user_id, company_id, is_primary)
    select v_uid, id, true from public.companies where code = 'FPI'
    on conflict do nothing;
  insert into public.user_roles(user_id, role_id, company_id)
    select v_uid, id, null from public.roles where code = 'super_admin'
    on conflict do nothing;
end $$;
