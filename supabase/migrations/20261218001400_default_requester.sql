-- By default every user may raise purchase and payment requests: each profile gets the Requester role
-- (all companies). Creating a request still needs a company/department membership, which only an
-- administrator assigns, so a new sign-up can do nothing until then.
create or replace function app.grant_default_requester()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.user_roles(user_id, role_id, company_id, department_id)
  select new.id, r.id, null, null from public.roles r where r.code = 'requester'
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists trg_profile_default_requester on public.profiles;
create trigger trg_profile_default_requester after insert on public.profiles
  for each row execute function app.grant_default_requester();

-- existing users
insert into public.user_roles(user_id, role_id, company_id, department_id)
select p.id, r.id, null, null from public.profiles p cross join public.roles r
where r.code = 'requester'
  and not exists (select 1 from public.user_roles ur where ur.user_id = p.id and ur.role_id = r.id and ur.company_id is null and ur.department_id is null)
on conflict do nothing;

-- "Awaiting access" now means: no company membership and no role besides the default Requester.
create or replace function public.pending_users()
returns table(id uuid, email text, full_name text, created_at timestamptz, email_confirmed boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.email, p.full_name, p.created_at, (u.email_confirmed_at is not null)
  from public.profiles p join auth.users u on u.id = p.id
  where app.has_permission('admin.users') and p.is_active
    and not exists (select 1 from public.company_memberships m where m.user_id = p.id and m.is_active)
    and not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = p.id and ur.is_active and r.code <> 'requester')
  order by p.created_at desc
$$;
revoke all on function public.pending_users() from public, anon;
grant execute on function public.pending_users() to authenticated;
