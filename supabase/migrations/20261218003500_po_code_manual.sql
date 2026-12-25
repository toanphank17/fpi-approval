-- Tom (2026-12-25): the requester types the PO code when creating a purchase request (no automatic code), and the
-- sequence always has 3 digits: YYMMDD_<THEP|THUNG|MAY|KHAC>_NNN_DNMH, e.g. 261225_THEP_002_DNMH.
-- The code is required to submit, must match the request's category and is unique among purchase requests.
-- Linked payment requests still take the purchase's code with _DNTT (unchanged).

drop trigger if exists trg_purchase_po_code on public.requests;
create unique index if not exists requests_po_code_purchase_uq on public.requests (po_code)
  where request_type = 'purchase' and po_code is not null;

create or replace function app.check_po_code(p_code text, p_class text, p_request uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_date date;
begin
  if p_code is null or btrim(p_code) = '' then perform app.err('PO_CODE_REQUIRED'); end if;
  if p_code !~ '^[0-9]{6}_(THEP|THUNG|MAY|KHAC)_[0-9]{3}_DNMH$' then perform app.err('PO_CODE_FORMAT'); end if;
  begin
    v_date := to_date(substr(p_code, 1, 6), 'YYMMDD');
    if to_char(v_date, 'YYMMDD') <> substr(p_code, 1, 6) then perform app.err('PO_CODE_FORMAT'); end if;
  exception when others then
    if sqlerrm like 'FPI:%' then raise; end if;
    perform app.err('PO_CODE_FORMAT');
  end;
  if split_part(p_code, '_', 2) <> app.po_category(p_class) then perform app.err('PO_CODE_CATEGORY', app.po_category(p_class)); end if;
  if split_part(p_code, '_', 3) = '000' then perform app.err('PO_CODE_FORMAT'); end if;
  if exists (select 1 from public.requests r where r.request_type = 'purchase' and r.po_code = p_code
              and (p_request is null or r.id <> p_request)) then
    perform app.err('PO_CODE_TAKEN');
  end if;
end $$;

-- A hint for the form only (the next free number for today and the category); nothing is reserved.
create or replace function public.suggest_po_code(p_classification text) returns text
language sql stable security definer set search_path = '' as $$
  select x.prefix || lpad((coalesce(max(nullif(regexp_replace(r.po_code, '^.*_([0-9]{3})_DNMH$', '\1'), r.po_code)::int), 0) + 1)::text, 3, '0') || '_DNMH'
    from (select to_char((now() at time zone 'Asia/Ho_Chi_Minh')::date, 'YYMMDD') || '_' || app.po_category(coalesce(p_classification, 'other')) || '_' as prefix) x
    left join public.requests r on r.request_type = 'purchase' and r.po_code like x.prefix || '%'
   group by x.prefix
$$;

-- The requester sets or corrects the code while the request is a draft or returned.
create or replace function public.set_po_code(p_request uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); r public.requests; v_code text := upper(btrim(coalesce(p_code, '')));
begin
  select * into r from public.requests where id = p_request for update;
  if not found or r.request_type <> 'purchase' then perform app.err('NOT_FOUND'); end if;
  if r.requester_id <> v_uid then perform app.err('NOT_AUTHORIZED'); end if;
  if r.status not in ('draft', 'returned') then perform app.err('REQUEST_NOT_EDITABLE'); end if;
  if v_code is not distinct from r.po_code then return; end if;
  perform app.check_po_code(v_code, r.classification, r.id);
  update public.requests set po_code = v_code where id = p_request;
  perform app.audit('request.po_code_set', 'request', p_request, p_request, r.current_revision, null,
    jsonb_build_object('po_code', r.po_code), jsonb_build_object('po_code', v_code));
end $$;

-- Submitting a purchase request needs a valid PO code (format, category, unique).
create or replace function app.trg_purchase_po_required() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.request_type = 'purchase' and old.status in ('draft', 'returned')
     and new.status not in ('draft', 'returned', 'cancelled') then
    perform app.check_po_code(new.po_code, new.classification, new.id);
  end if;
  return new;
end $$;
drop trigger if exists trg_purchase_po_required on public.requests;
create trigger trg_purchase_po_required before update of status on public.requests
  for each row execute function app.trg_purchase_po_required();

drop function if exists public.create_request(text, uuid, uuid, text, text);
create or replace function public.create_request(p_type text, p_company uuid, p_department uuid, p_title text,
  p_classification text default 'other', p_po_code text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); v_id uuid; v_date date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
        v_code text := nullif(upper(btrim(coalesce(p_po_code, ''))), '');
begin
  perform app.begin_correlation();
  if p_type not in ('purchase','payment') then perform app.err('INVALID_REQUEST_TYPE'); end if;
  if not app.has_permission('request.create', p_company, p_department) then perform app.err('NOT_AUTHORIZED'); end if;
  if not exists (select 1 from public.departments d where d.id = p_department and d.company_id = p_company and d.is_active) then
    perform app.err('INVALID_DEPARTMENT');
  end if;
  if p_type = 'purchase' and v_code is not null then perform app.check_po_code(v_code, coalesce(p_classification, 'other'), null); end if;
  insert into public.requests(request_type, request_no, title, company_id, department_id, requester_id, classification, request_date, po_code)
  values (p_type, app.next_request_no(p_type, v_date), btrim(p_title), p_company, p_department, v_uid, coalesce(p_classification, 'other'), v_date,
          case when p_type = 'purchase' then v_code end)
  returning id into v_id;
  if p_type = 'purchase' then insert into public.purchase_requests(request_id) values (v_id);
  else insert into public.payment_requests(request_id) values (v_id); end if;
  perform app.audit('request.created', 'request', v_id, v_id, 0, 'submission', null, jsonb_build_object('type', p_type, 'title', p_title, 'po_code', v_code));
  return v_id;
end $$;

revoke all on function public.create_request(text, uuid, uuid, text, text, text) from public, anon;
revoke all on function public.set_po_code(uuid, text) from public, anon;
revoke all on function public.suggest_po_code(text) from public, anon;
revoke all on function app.check_po_code(text, text, uuid) from public, anon, authenticated;
grant execute on function public.create_request(text, uuid, uuid, text, text, text) to authenticated;
grant execute on function public.set_po_code(uuid, text) to authenticated;
grant execute on function public.suggest_po_code(text) to authenticated;
