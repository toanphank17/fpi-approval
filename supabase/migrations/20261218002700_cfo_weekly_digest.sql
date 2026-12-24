-- Tom (2026-12-24): purchase requests on routes A and B are summarised to the CFO once a week.
-- One email per CFO holder per ISO week (idempotent), listing route A/B purchases submitted or finished in the last 7 days.
create or replace function public.enqueue_cfo_weekly_digest() returns int
language plpgsql security definer set search_path = '' as $$
declare v_items jsonb; v_week text := to_char(now() at time zone 'Asia/Bangkok', 'IYYY-"W"IW'); n int := 0; u record;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'no', r.request_no, 'title', r.title, 'route', r.route_code, 'status', r.status,
           'amount', r.total_amount, 'requester', p.full_name, 'company', c.code,
           'submitted_at', r.submitted_at, 'done_at', coalesce(r.completed_at, r.approved_at, r.rejected_at))
         order by r.route_code, r.request_no), '[]'::jsonb)
    into v_items
    from public.requests r
    join public.profiles p on p.id = r.requester_id
    join public.companies c on c.id = r.company_id
   where r.request_type = 'purchase' and r.route_code in ('A', 'B') and r.status <> 'draft'
     and (r.submitted_at >= now() - interval '7 days'
          or coalesce(r.completed_at, r.approved_at, r.rejected_at) >= now() - interval '7 days');
  if jsonb_array_length(v_items) = 0 then return 0; end if;

  for u in select distinct p.id, p.email, coalesce(up.locale, 'vi') as locale, p.is_demo
             from public.user_roles ur
             join public.roles ro on ro.id = ur.role_id and ro.code = 'cfo'
             join public.profiles p on p.id = ur.user_id and p.is_active
             left join public.user_preferences up on up.user_id = p.id
            where ur.is_active loop
    insert into public.email_outbox(recipient_user_id, recipient_email, locale, event_type, payload, idempotency_key)
    values (u.id, u.email, u.locale, 'cfo_weekly_digest',
            jsonb_build_object('items', v_items, 'week', v_week, 'path', '/requests?type=purchase', 'is_demo_recipient', u.is_demo),
            'cfo_weekly:' || v_week || ':' || u.id::text)
    on conflict (idempotency_key) do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.enqueue_cfo_weekly_digest() from public, anon, authenticated;
grant execute on function public.enqueue_cfo_weekly_digest() to service_role;
