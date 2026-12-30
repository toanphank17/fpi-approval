-- Tom (2026-12-30): emails follow the approval chain. When a request reaches a step, the people who have to
-- check or approve it get an email ("[Cần xử lý] ..."); the requester gets an email when the request is fully
-- approved, rejected or returned. Every other event stays an in-app notice only. Overrides the 0032 rule
-- (one email to the requester at the end).
update public.system_settings set value = '["approval_required","fully_approved","request_rejected","request_returned"]'::jsonb,
  description = 'Request events that are also sent by email: the next step''s approvers, and the requester at the end'
 where key = 'email_events';

create or replace function app.notify(p_user uuid, p_request uuid, p_event text, p_key text, p_stage uuid default null, p_extra jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_payload jsonb; v_pref record; v_prof record; v_events jsonb; v_mail boolean;
begin
  select id, email, is_active, is_demo into v_prof from public.profiles where id = p_user;
  if not found or not v_prof.is_active then return; end if;
  v_payload := app.request_email_payload(p_request, p_event, p_stage) || coalesce(p_extra, '{}'::jsonb)
               || jsonb_build_object('is_demo_recipient', v_prof.is_demo);
  insert into public.notifications(user_id, request_id, event_type, params)
  values (p_user, p_request, p_event, v_payload - 'amount' - 'is_demo_recipient');

  select value into v_events from public.system_settings where key = 'email_events';
  v_mail := v_events is null or (jsonb_typeof(v_events) = 'array' and v_events ? p_event);
  -- the person who has to act on the next step always gets the email; the other events go to the requester only
  if v_mail and p_event <> 'approval_required' and app.setting_bool('email_requester_only', false) then
    v_mail := exists (select 1 from public.requests r where r.id = p_request and r.requester_id = p_user);
  end if;
  if not v_mail then return; end if;

  select coalesce(up.locale, 'vi') as locale, coalesce(up.email_notifications, true) as email_on
    into v_pref from (select 1) x left join public.user_preferences up on up.user_id = p_user;
  if v_pref.email_on then
    insert into public.email_outbox(recipient_user_id, recipient_email, locale, event_type, request_id, payload, idempotency_key)
    values (p_user, v_prof.email, v_pref.locale, p_event, p_request, v_payload, p_key || ':' || p_user::text)
    on conflict (idempotency_key) do nothing;
  end if;
end $$;
