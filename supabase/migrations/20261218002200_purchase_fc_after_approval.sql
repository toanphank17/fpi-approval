-- Tom's purchase table (2026-12-18): Route A = Requester -> Factory Manager -> FPI (FC) check, Route S = ... -> CFO ->
-- FPI (FC) check. There is no PO step in between, so the FC check of a purchase request opens as soon as it is
-- fully approved (before, it waited for a PO reference to be recorded, which nobody was asked to do).

create or replace function app.trg_purchase_open_fc_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.request_type = 'purchase' and exists (
       select 1 from public.workflow_instances wi join public.workflow_versions wv on wv.id = wi.workflow_version_id
        where wi.id = new.active_instance_id and wv.post_review_enabled and wv.post_review_role_id is not null) then
    perform app.open_post_review(new.id);
  end if;
  return null;
end $$;

drop trigger if exists trg_purchase_open_fc_check on public.requests;
create trigger trg_purchase_open_fc_check after update of status on public.requests
  for each row when (new.status = 'approved' and old.status is distinct from 'approved')
  execute function app.trg_purchase_open_fc_check();

-- A PO reference can still be noted afterwards; it no longer moves the request or opens the FC check twice.
create or replace function public.record_purchase_execution(p_request uuid, p_po_reference text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests;
begin
  perform app.begin_correlation();
  select * into r from public.requests where id = p_request for update;
  if not found or not app.can_view_request(p_request) then perform app.err('NOT_FOUND'); end if;
  if r.request_type <> 'purchase' or r.status not in ('approved', 'in_execution', 'completed') then perform app.err('INVALID_STATE'); end if;
  if not (r.requester_id = v_uid or app.has_permission('purchase.record_execution', r.company_id, r.department_id)) then
    perform app.err('NOT_AUTHORIZED');
  end if;
  if coalesce(char_length(btrim(p_po_reference)), 0) < 2 then perform app.err('PO_REFERENCE_REQUIRED'); end if;
  update public.purchase_requests set po_reference = btrim(p_po_reference), execution_recorded_at = now(), execution_recorded_by = v_uid
    where request_id = p_request;
  update public.requests set lock_version = lock_version + 1 where id = p_request;
  perform app.audit('purchase.execution_recorded', 'request', p_request, p_request, r.current_revision, null, null,
                    jsonb_build_object('po_reference', p_po_reference, 'key', p_idempotency_key));
  return jsonb_build_object('status', 'ok');
end $$;

-- Routes that end with the FC check (payment A, purchase A and S) send the final notice when FC finishes,
-- from the post-review trigger; the others send it on approval.
create or replace function app.trg_request_final_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  select wt.code into v_code from public.workflow_instances wi
    join public.workflow_versions wv on wv.id = wi.workflow_version_id
    join public.workflow_templates wt on wt.id = wv.template_id
    where wi.id = new.active_instance_id;
  if v_code is distinct from 'PAY_A' and v_code is distinct from 'PR_A' and v_code is distinct from 'PR_S' then
    perform app.notify_prior_actors(new.id, new.active_instance_id, 'fully_approved',
      'fully_approved:' || new.active_instance_id::text, auth.uid(), false);
  end if;
  return null;
end $$;

-- purchase requests already approved: open their FC check now
do $$
declare x record;
begin
  for x in select r.id from public.requests r
             join public.workflow_instances wi on wi.id = r.active_instance_id
             join public.workflow_versions wv on wv.id = wi.workflow_version_id
            where r.request_type = 'purchase' and r.status in ('approved', 'in_execution')
              and wv.post_review_enabled and wv.post_review_role_id is not null
              and not exists (select 1 from public.post_reviews p where p.instance_id = wi.id) loop
    perform app.open_post_review(x.id);
  end loop;
end $$;
