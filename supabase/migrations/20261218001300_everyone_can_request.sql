-- Every operational role may raise purchase and payment requests (and comment on them).
-- Administrative roles (system administration) and the auditor (independent read-only control) are left out.
-- Self-approval stays blocked: a person never approves a stage of their own request.
insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where not r.is_administrative
  and r.code <> 'auditor'
  and p.code in ('request.create', 'request.comment')
on conflict do nothing;
