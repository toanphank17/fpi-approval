-- Tom (2026-12-24 15:58):
-- 1) Every purchase request gets a PO code YYMMDD_<category>_<NNN>_DNMH, e.g. 261224_THEP_001_DNMH = the first steel
--    request of that day. Categories: THEP (steel), THUNG (carton), MAY (subcontracted sewing), KHAC (other).
--    A payment request linked to a purchase carries the same code ending in _DNTT, so the two sort together.
-- 2) Company / department choices: Đại Phát (Mua hàng, Kế toán, Hành chính nhân sự, Sản xuất), then FPI.

-- 1) PO code -------------------------------------------------------------------
alter table public.requests add column if not exists po_code text;
create index if not exists requests_po_code_idx on public.requests (po_code);

create table if not exists public.po_counters (
  counter_date date not null, category text not null, last_no int not null default 0,
  primary key (counter_date, category));
alter table public.po_counters enable row level security;   -- written only by the functions below

create or replace function app.po_category(p_class text) returns text language sql immutable set search_path = '' as $$
  select case p_class when 'steel' then 'THEP' when 'carton' then 'THUNG' when 'subcontract_sewing' then 'MAY' else 'KHAC' end
$$;

create or replace function app.next_po_code(p_date date, p_class text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_cat text := app.po_category(p_class); v_no int;
begin
  insert into public.po_counters(counter_date, category, last_no) values (p_date, v_cat, 1)
  on conflict (counter_date, category) do update set last_no = public.po_counters.last_no + 1
  returning last_no into v_no;
  return to_char(p_date, 'YYMMDD') || '_' || v_cat || '_' || lpad(v_no::text, 3, '0') || '_DNMH';
end $$;

-- purchase: code on creation; re-coded if the category changes while it is still a draft or returned
create or replace function app.trg_purchase_po_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.request_type <> 'purchase' then return new; end if;
  if tg_op = 'INSERT' and new.po_code is null then
    new.po_code := app.next_po_code(coalesce(new.request_date, (now() at time zone 'Asia/Ho_Chi_Minh')::date), new.classification);
  elsif tg_op = 'UPDATE' and new.status in ('draft', 'returned')
        and app.po_category(new.classification) is distinct from app.po_category(old.classification) then
    new.po_code := app.next_po_code(coalesce(new.request_date, (now() at time zone 'Asia/Ho_Chi_Minh')::date), new.classification);
  end if;
  return new;
end $$;
drop trigger if exists trg_purchase_po_code on public.requests;
create trigger trg_purchase_po_code before insert or update of classification on public.requests
  for each row execute function app.trg_purchase_po_code();

-- payment: the linked purchase's code with _DNTT
create or replace function app.trg_payment_po_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.requests set po_code = (
      select regexp_replace(p.po_code, '_DNMH$', '_DNTT') from public.requests p where p.id = new.related_purchase_request_id)
   where id = new.request_id;
  return null;
end $$;
drop trigger if exists trg_payment_po_code on public.payment_requests;
create trigger trg_payment_po_code after insert or update of related_purchase_request_id on public.payment_requests
  for each row execute function app.trg_payment_po_code();

-- a purchase re-coded while a draft payment already points to it
create or replace function app.trg_purchase_po_code_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.requests r set po_code = regexp_replace(new.po_code, '_DNMH$', '_DNTT')
    from public.payment_requests pr where pr.request_id = r.id and pr.related_purchase_request_id = new.id;
  return null;
end $$;
drop trigger if exists trg_purchase_po_code_follow on public.requests;
create trigger trg_purchase_po_code_follow after update of po_code on public.requests
  for each row when (new.request_type = 'purchase' and new.po_code is distinct from old.po_code)
  execute function app.trg_purchase_po_code_follow();

-- existing requests, in creation order
do $$
declare x record;
begin
  for x in select id, request_date, classification, created_at from public.requests
            where request_type = 'purchase' and po_code is null order by created_at loop
    update public.requests set po_code = app.next_po_code(coalesce(x.request_date, x.created_at::date), x.classification) where id = x.id;
  end loop;
  update public.requests r set po_code = regexp_replace(p.po_code, '_DNMH$', '_DNTT')
    from public.payment_requests pr join public.requests p on p.id = pr.related_purchase_request_id
   where pr.request_id = r.id and r.po_code is null;
end $$;

-- 2) Departments -------------------------------------------------------------------
insert into public.departments(company_id, code, name_vi, name_en)
select c.id, d.code, d.vi, d.en from public.companies c,
  (values ('PUR', 'Mua hàng', 'Purchasing'), ('ACC', 'Kế toán', 'Accounting'), ('HR', 'Hành chính nhân sự', 'HR & Administration'), ('PROD', 'Sản xuất', 'Production')) d(code, vi, en)
 where c.code = 'DAI_PHAT' and not exists (select 1 from public.departments x where x.company_id = c.id and x.code = d.code);
update public.departments d set is_active = (d.code in ('PUR', 'ACC', 'HR', 'PROD')),
       name_vi = case d.code when 'HR' then 'Hành chính nhân sự' else d.name_vi end
  from public.companies c where c.id = d.company_id and c.code = 'DAI_PHAT';

insert into public.departments(company_id, code, name_vi, name_en)
select c.id, 'FPI', 'FPI', 'FPI' from public.companies c
 where c.code = 'FPI' and not exists (select 1 from public.departments x where x.company_id = c.id and x.code = 'FPI');
update public.departments d set is_active = (d.code = 'FPI')
  from public.companies c where c.id = d.company_id and c.code = 'FPI';

-- Anyone allowed to create requests may file them under any of these departments (Tom's list), so membership of a
-- specific department is no longer required to create one.
create or replace function public.create_request(p_type text, p_company uuid, p_department uuid, p_title text, p_classification text default 'other')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := app.require_user(); v_id uuid; v_date date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  perform app.begin_correlation();
  if p_type not in ('purchase','payment') then perform app.err('INVALID_REQUEST_TYPE'); end if;
  if not app.has_permission('request.create', p_company, p_department) then perform app.err('NOT_AUTHORIZED'); end if;
  if not exists (select 1 from public.departments d where d.id = p_department and d.company_id = p_company and d.is_active) then
    perform app.err('INVALID_DEPARTMENT');
  end if;
  insert into public.requests(request_type, request_no, title, company_id, department_id, requester_id, classification, request_date)
  values (p_type, app.next_request_no(p_type, v_date), btrim(p_title), p_company, p_department, v_uid, coalesce(p_classification, 'other'), v_date)
  returning id into v_id;
  if p_type = 'purchase' then insert into public.purchase_requests(request_id) values (v_id);
  else insert into public.payment_requests(request_id) values (v_id); end if;
  perform app.audit('request.created', 'request', v_id, v_id, 0, 'submission', null, jsonb_build_object('type', p_type, 'title', p_title));
  return v_id;
end $$;
