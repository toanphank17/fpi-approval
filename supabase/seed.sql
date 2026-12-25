-- DEMO DATA ONLY — fictional people, companies and requests. Never load into production.
-- All demo e-mail addresses use the reserved .test TLD and are flagged is_demo, so they are never delivered.
-- Demo password for every account: Demo@123456  (see README "Demo accounts")

-- some demo payments are tied to another person's purchase; the own-purchase rule is switched back on at the end
update public.system_settings set value = 'false'::jsonb where key = 'payment_own_purchase_only';
-- demo users live in the older departments; they are switched off again at the end (Tom's list, 2026-12-24)
update public.departments set is_active = true;

-- ---------------------------------------------------------------------------
-- Departments & positions
-- ---------------------------------------------------------------------------
insert into public.departments(company_id, code, name_vi, name_en)
select c.id, d.code, d.vi, d.en from public.companies c join (values
  ('DAI_PHAT','PROD','Sản xuất','Production'), ('DAI_PHAT','PUR','Mua hàng','Purchasing'), ('DAI_PHAT','ACC','Kế toán','Accounting'),
  ('DAI_PHAT','WH','Kho','Warehouse'), ('DAI_PHAT','QC','Quản lý chất lượng','Quality Control'), ('DAI_PHAT','BOD','Ban giám đốc','Board of Directors'),
  ('FPI','FIN','Tài chính','Finance'), ('FPI','BOD','Ban giám đốc','Board of Directors'), ('FPI','IT','Công nghệ thông tin','IT')
) d(company, code, vi, en) on d.company = c.code
on conflict (company_id, code) do nothing;

insert into public.positions(company_id, code, name_vi, name_en)
select c.id, p.code, p.vi, p.en from public.companies c join (values
  ('DAI_PHAT','STAFF','Nhân viên','Staff'), ('DAI_PHAT','PM','Quản lý dự án','Project Manager'), ('DAI_PHAT','DEPUTY','Phó giám đốc','Deputy Director'),
  ('DAI_PHAT','ACCT','Kế toán','Accountant'), ('DAI_PHAT','FM','Giám đốc nhà máy','Factory Manager'), ('DAI_PHAT','DIR','Giám đốc','Director'),
  ('FPI','FC','Kiểm soát tài chính','Financial Controller'), ('FPI','DIR','Giám đốc','Director'), ('FPI','ADMIN','Quản trị hệ thống','System Administrator')
) p(company, code, vi, en) on p.company = c.code;

update public.companies set tax_code = '0000000001', address = 'Demo address, Hà Nội' where code = 'FPI';
update public.companies set tax_code = '0000000002', address = 'Demo address, Khu công nghiệp Demo' where code = 'DAI_PHAT';

-- ---------------------------------------------------------------------------
-- Demo users (auth + profile + memberships + roles)
-- ---------------------------------------------------------------------------
select set_config('app.seeding', 'on', false);
create temporary table demo_users(email text, full_name text, company text, dept text, pos text, roles text[], role_company text);
insert into demo_users values
  ('superadmin@fpi-demo.test',  'Demo Quản trị Cấp cao',     'FPI',      'IT',   'ADMIN',  array['super_admin'], 'FPI'),
  ('admin@fpi-demo.test',       'Demo Quản trị viên',        'FPI',      'IT',   'ADMIN',  array['admin'], 'FPI'),
  ('requester@fpi-demo.test',   'Demo Nguyễn Văn An',        'DAI_PHAT', 'PROD', 'STAFF',  array['requester'], 'DAI_PHAT'),
  ('pm@fpi-demo.test',          'Demo Lê Thị Hoa (PM)',      'DAI_PHAT', 'PROD', 'PM',     array['requester'], 'DAI_PHAT'),
  ('deputy@fpi-demo.test',      'Demo Phạm Quốc Bảo',        'DAI_PHAT', 'PUR',  'DEPUTY', array['deputy_director'], 'DAI_PHAT'),
  ('accountant@fpi-demo.test',  'Demo Trần Thu Hà',          'DAI_PHAT', 'ACC',  'ACCT',   array['factory_accountant'], 'DAI_PHAT'),
  ('fm@fpi-demo.test',          'Demo Hoàng Minh Đức',       'DAI_PHAT', 'BOD',  'FM',     array['factory_manager'], 'DAI_PHAT'),
  ('dpdirector@fpi-demo.test',  'Demo Vũ Thành Long',        'DAI_PHAT', 'BOD',  'DIR',    array['dp_director'], 'DAI_PHAT'),
  ('fpiteam@fpi-demo.test',     'Demo Đỗ Ngọc Lan',          'FPI',      'FIN',  'FC',     array['fpi_team'], 'FPI'),
  ('fpidirector@fpi-demo.test', 'Demo Bùi Quang Huy',        'FPI',      'BOD',  'DIR',    array['fpi_director', 'ceo_approver'], 'FPI'),
  ('cfo@fpi-demo.test',         'Demo Giám đốc tài chính',   'FPI',      'BOD',  'DIR',    array['cfo'], 'FPI'),
  ('fpicc@fpi-demo.test',       'Demo Nhận CC FPI',          'FPI',      'FIN',  'FC',     array['fpi_cc'], 'FPI'),
  ('storekeeper@fpi-demo.test', 'Demo Ngô Văn Tài',          'DAI_PHAT', 'WH',   'STAFF',  array['storekeeper'], 'DAI_PHAT'),
  ('qc@fpi-demo.test',          'Demo Đặng Thị Mai',         'DAI_PHAT', 'QC',   'STAFF',  array['quality_control'], 'DAI_PHAT'),
  ('viewer@fpi-demo.test',      'Demo Người xem',            'DAI_PHAT', 'BOD',  'STAFF',  array['viewer'], 'DAI_PHAT'),
  ('auditor@fpi-demo.test',     'Demo Kiểm toán viên',       'FPI',      'FIN',  'FC',     array['auditor'], 'FPI');

do $$
declare u record; v_id uuid; v_company uuid; v_dept uuid; v_pos uuid; r text;
begin
  for u in select * from demo_users loop
    v_id := gen_random_uuid();
    insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                           created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', u.email,
            extensions.crypt('Demo@123456', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
            jsonb_build_object('full_name', u.full_name), now(), now(), '', '', '', '');
    insert into auth.identities(id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now());
    insert into public.profiles(id, email, full_name, is_demo) values (v_id, u.email, u.full_name, true)
      on conflict (id) do update set full_name = excluded.full_name, is_demo = true;
    insert into public.user_preferences(user_id, locale) values (v_id, 'vi') on conflict (user_id) do update set locale = 'vi';
    select id into v_company from public.companies where code = u.company;
    select id into v_dept from public.departments where company_id = v_company and code = u.dept;
    select id into v_pos from public.positions where company_id = v_company and code = u.pos;
    insert into public.company_memberships(user_id, company_id, department_id, position_id, is_primary) values (v_id, v_company, v_dept, v_pos, true);
    foreach r in array u.roles loop
      insert into public.user_roles(user_id, role_id, company_id)
      values (v_id, (select id from public.roles where code = r), (select id from public.companies where code = u.role_company));
    end loop;
  end loop;
end $$;

-- The deputy director also raises purchase requests for the purchasing department
insert into public.user_roles(user_id, role_id, company_id)
select p.id, (select id from public.roles where code = 'requester'), (select id from public.companies where code = 'DAI_PHAT')
from public.profiles p where p.email = 'deputy@fpi-demo.test';
-- Requesters and the PM may raise requests for Production and Purchasing
insert into public.company_memberships(user_id, company_id, department_id)
select p.id, d.company_id, d.id from public.profiles p, public.departments d
where p.email in ('requester@fpi-demo.test','pm@fpi-demo.test') and d.code = 'PUR'
  and d.company_id = (select id from public.companies where code = 'DAI_PHAT');

-- ---------------------------------------------------------------------------
-- Demo suppliers (fictional)
-- ---------------------------------------------------------------------------
insert into public.suppliers(company_id, code, name, tax_code, contact_name, phone, email, address, bank_account_no, bank_name)
select c.id, s.code, s.name, s.tax, s.contact, s.phone, s.email, 'Demo address', s.acct, 'Ngân hàng Demo'
from public.companies c, (values
  ('SUP-STEEL-A', 'Công ty TNHH Thép Demo Alpha', '9900000001', 'Demo Mr. Khánh', '0900000001', 'sales@steel-alpha.fpi-demo.test', '1000000001'),
  ('SUP-STEEL-B', 'Công ty CP Thép Demo Beta', '9900000002', 'Demo Ms. Linh', '0900000002', 'sales@steel-beta.fpi-demo.test', '1000000002'),
  ('SUP-STEEL-C', 'Công ty TNHH Kim khí Demo Gamma', '9900000003', 'Demo Mr. Sơn', '0900000003', 'sales@gamma.fpi-demo.test', '1000000003'),
  ('SUP-CARTON-A', 'Công ty Bao bì Demo Delta', '9900000004', 'Demo Ms. Thảo', '0900000004', 'sales@delta.fpi-demo.test', '1000000004'),
  ('SUP-CARTON-B', 'Công ty Bao bì Demo Epsilon', '9900000005', 'Demo Mr. Hải', '0900000005', 'sales@epsilon.fpi-demo.test', '1000000005'),
  ('SUP-CARTON-C', 'Xưởng Thùng carton Demo Zeta', '9900000006', 'Demo Ms. Yến', '0900000006', 'sales@zeta.fpi-demo.test', '1000000006'),
  ('SUP-SEW-A', 'Xưởng May gia công Demo Eta', '9900000007', 'Demo Ms. Nga', '0900000007', 'sales@eta.fpi-demo.test', '1000000007'),
  ('SUP-OFF-A', 'Công ty Thiết bị Demo Theta', '9900000008', 'Demo Mr. Phúc', '0900000008', 'sales@theta.fpi-demo.test', '1000000008'),
  ('SUP-OFF-B', 'Công ty Thiết bị Demo Iota', '9900000009', 'Demo Ms. Vân', '0900000009', 'sales@iota.fpi-demo.test', '1000000009'),
  ('SUP-OFF-C', 'Công ty Thiết bị Demo Kappa', '9900000010', 'Demo Mr. Tùng', '0900000010', 'sales@kappa.fpi-demo.test', '1000000010')
) s(code, name, tax, contact, phone, email, acct)
where c.code = 'DAI_PHAT';

-- ---------------------------------------------------------------------------
-- Helpers for building demo requests through the real workflow engine
-- ---------------------------------------------------------------------------
create or replace function pg_temp.act_as(p_email text) returns uuid language plpgsql as $$
declare v uuid;
begin
  select id into v from public.profiles where email = p_email;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v, 'role', 'authenticated')::text, true);
  perform set_config('app.correlation_id', gen_random_uuid()::text, true);
  return v;
end $$;

create or replace function pg_temp.attach(p_request uuid, p_category text, p_title text, p_email text) returns uuid language plpgsql as $$
declare v_doc uuid; v_user uuid; r record;
begin
  select id into v_user from public.profiles where email = p_email;
  select * into r from public.requests where id = p_request;
  insert into public.documents(request_id, category, title, created_by, current_version_no) values (p_request, p_category, p_title, v_user, 1)
  returning id into v_doc;
  insert into public.document_versions(document_id, request_id, request_revision, version_no, category, original_filename, storage_path, mime_type,
                                       file_size, sha256, uploaded_by, stage_key, status)
  values (v_doc, p_request, r.current_revision, 1, p_category, p_title || '.pdf',
          r.company_id::text || '/' || r.id::text || '/' || v_doc::text || '/v1-' || gen_random_uuid()::text || '.pdf',
          'application/pdf', 651, '52570e754b12ac17ab8109f41905b6f275c0e30756cd50fbae0acd1a10a84924', v_user, 'submission', 'active');
  return v_doc;
end $$;

create or replace function pg_temp.dept(p_code text) returns uuid language sql as $$
  select d.id from public.departments d join public.companies c on c.id = d.company_id where c.code = 'DAI_PHAT' and d.code = p_code
$$;
create or replace function pg_temp.home_dept(p_email text) returns uuid language sql as $$
  select m.department_id from public.company_memberships m join public.profiles p on p.id = m.user_id where p.email = p_email and m.is_primary
$$;
create or replace function pg_temp.dp() returns uuid language sql as $$ select id from public.companies where code = 'DAI_PHAT' $$;
create or replace function pg_temp.sup(p_code text) returns uuid language sql as $$ select id from public.suppliers where code = p_code $$;
create or replace function pg_temp.lv(p_req uuid) returns int language sql as $$ select lock_version from public.requests where id = p_req $$;
create or replace function pg_temp.task(p_req uuid) returns uuid language sql as $$
  select t.id from public.approval_tasks t join public.requests r on r.id = t.request_id and t.instance_id = r.active_instance_id
  where t.request_id = p_req and t.status = 'pending' $$;
create or replace function pg_temp.rev(p_req uuid) returns int language sql as $$ select current_revision from public.requests where id = p_req $$;
create or replace function pg_temp.decide(p_req uuid, p_email text, p_action text, p_comment text default null) returns void language plpgsql as $$
begin
  perform pg_temp.act_as(p_email);
  perform public.act_on_task(pg_temp.task(p_req), p_action, pg_temp.rev(p_req), p_comment, gen_random_uuid()::text);
end $$;

-- Build a purchase request with items and quotations. p_quotes: [{supplier, vat, freight, prices:[...]}], p_select = index (0-based)
create or replace function pg_temp.make_pr(p_email text, p_title text, p_class text, p_items jsonb, p_quotes jsonb, p_select int, p_submit boolean)
returns uuid language plpgsql as $$
declare v_req uuid; q jsonb; v_q uuid; v_sel uuid; v_items jsonb; i int; v_ids uuid[]; v_lines jsonb;
begin
  perform pg_temp.act_as(p_email);
  v_req := public.create_request('purchase', pg_temp.dp(), pg_temp.home_dept(p_email), p_title, p_class);
  perform public.save_purchase_request(v_req, pg_temp.lv(v_req), jsonb_build_object(
    'required_delivery_date', (current_date + 14)::text, 'delivery_location', 'Kho nhà máy Đại Phát (demo)',
    'purpose', 'Phục vụ sản xuất đơn hàng demo / Production of demo order', 'items', p_items));
  select array_agg(id order by line_no) into v_ids from public.purchase_request_items where request_id = v_req;
  for q in select * from jsonb_array_elements(p_quotes) loop
    v_lines := '[]'::jsonb;
    for i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
      v_lines := v_lines || jsonb_build_object('pr_item_id', v_ids[i], 'unit_price', (q->'prices'->>(i-1))::numeric);
    end loop;
    v_q := public.save_quotation(v_req, pg_temp.lv(v_req), jsonb_build_object('supplier_id', pg_temp.sup(q->>'supplier'),
      'quotation_ref', 'BG-' || (q->>'supplier'), 'quotation_date', (current_date - 3)::text, 'delivery_lead_time', '7 ngày / 7 days',
      'payment_terms', '30 ngày / 30 days', 'warranty', '12 tháng / 12 months', 'vat_rate', q->>'vat',
      'freight_cost', coalesce(q->>'freight', '0'), 'items', v_lines));
    if v_sel is null and (select count(*) from public.supplier_quotations where request_id = v_req) = p_select + 1 then v_sel := v_q; end if;
  end loop;
  perform pg_temp.attach(v_req, 'supplier_quotation', 'Bao gia NCC (demo)', p_email);
  if v_sel is not null then
    perform public.confirm_supplier_selection(v_req, pg_temp.lv(v_req), v_sel, 'Giá thấp nhất, đáp ứng tiến độ / Lowest price, meets lead time');
  end if;
  if p_submit then perform public.submit_request(v_req, pg_temp.lv(v_req), gen_random_uuid()::text); end if;
  return v_req;
end $$;

create or replace function pg_temp.make_pay(p_email text, p_title text, p_class text, p_type text, p_items jsonb, p_pr uuid, p_supplier text,
                                            p_invoice text, p_submit boolean)
returns uuid language plpgsql as $$
declare v_req uuid; v_data jsonb;
begin
  perform pg_temp.act_as(p_email);
  v_req := public.create_request('payment', pg_temp.dp(), pg_temp.home_dept(p_email), p_title, p_class);
  v_data := jsonb_build_object('payment_purpose', 'Thanh toán cho nhà cung cấp (demo) / Supplier payment (demo)', 'payment_type', p_type,
    'payment_due_date', (current_date + 7)::text, 'payment_method', 'bank_transfer',
    'beneficiary_name', (select name from public.suppliers where code = p_supplier),
    'bank_account_no', (select bank_account_no from public.suppliers where code = p_supplier), 'bank_name', 'Ngân hàng Demo',
    'supplier_id', pg_temp.sup(p_supplier), 'items', p_items);
  if p_invoice is not null then v_data := v_data || jsonb_build_object('invoice_no', p_invoice, 'invoice_date', (current_date - 2)::text); end if;
  if p_pr is not null then v_data := v_data || jsonb_build_object('related_purchase_request_id', p_pr, 'po_reference', 'PO-DEMO-' || left(p_pr::text, 4)); end if;
  perform public.save_payment_request(v_req, pg_temp.lv(v_req), v_data);
  if p_pr is null then
    -- every payment follows an approved purchase request (business rule); demo payments without their own
    -- purchase are tied to the approved sewing purchase
    update public.payment_requests set related_purchase_request_id = (
      select r.id from public.requests r where r.request_type = 'purchase' and r.company_id = pg_temp.dp()
         and r.status in ('approved','in_execution','completed') order by r.created_at limit 1)
    where request_id = v_req;
  end if;
  if p_type = 'regular' then
    perform pg_temp.attach(v_req, 'vat_invoice', 'Hoa don VAT (demo)', p_email);
    perform pg_temp.attach(v_req, 'goods_receipt_note', 'Phieu nhap kho (demo)', p_email);
  end if;
  perform pg_temp.attach(v_req, 'contract', 'Hop dong (demo)', p_email);
  if p_submit then perform public.submit_request(v_req, pg_temp.lv(v_req), gen_random_uuid()::text); end if;
  return v_req;
end $$;

-- ---------------------------------------------------------------------------
-- Demo requests
-- ---------------------------------------------------------------------------
do $$
declare pr1 uuid; pr2 uuid; pr3 uuid; pr4 uuid; pr5 uuid; pr6 uuid; pr7 uuid; pr8 uuid;
        p1 uuid; p2 uuid; p3 uuid; p4 uuid; p5 uuid; p6 uuid; p7 uuid; v_rec uuid; v_doc uuid;
begin
  -- Route S, steel, below 50M: fully approved, PO issued, waiting for FPI post-review
  pr1 := pg_temp.make_pr('requester@fpi-demo.test', 'Mua thép tấm SS400 cho line hàn', 'steel',
    '[{"item_code":"ST-001","item_name":"Thép tấm SS400 3mm","specification":"1250x2500mm","unit":"tấm","quantity":20,"unit_price":1500000},
      {"item_code":"ST-002","item_name":"Thép hộp 40x40","specification":"dày 1.4mm","unit":"cây","quantity":50,"unit_price":180000}]',
    '[{"supplier":"SUP-STEEL-A","vat":10,"prices":[1450000,175000]},{"supplier":"SUP-STEEL-B","vat":10,"prices":[1520000,182000]}]', 0, true);
  perform pg_temp.decide(pr1, 'fm@fpi-demo.test', 'approve', 'Đồng ý');
  perform pg_temp.decide(pr1, 'fpiteam@fpi-demo.test', 'approve', 'Checked');
  perform pg_temp.decide(pr1, 'cfo@fpi-demo.test', 'approve', 'Approved');
  perform pg_temp.decide(pr1, 'fpidirector@fpi-demo.test', 'approve', 'Đồng ý');
  perform pg_temp.act_as('deputy@fpi-demo.test');
  perform public.record_purchase_execution(pr1, 'PO-DP-2026-001', gen_random_uuid()::text);

  -- Route S, carton, above 50M: waiting for FPI Director
  pr2 := pg_temp.make_pr('pm@fpi-demo.test', 'Thùng carton 5 lớp cho đơn hàng xuất khẩu', 'carton',
    '[{"item_code":"CT-501","item_name":"Thùng carton 5 lớp","specification":"600x400x400mm, in 2 màu","unit":"thùng","quantity":10000,"unit_price":11000}]',
    '[{"supplier":"SUP-CARTON-A","vat":8,"prices":[10500]},{"supplier":"SUP-CARTON-B","vat":8,"prices":[11200]},{"supplier":"SUP-CARTON-C","vat":8,"prices":[10900]}]', 0, true);
  perform pg_temp.decide(pr2, 'fm@fpi-demo.test', 'approve', 'OK, chuyển GĐ FPI');

  -- Route A, routine, exactly 49,999,999 VND: waiting for Factory Manager
  pr3 := pg_temp.make_pr('requester@fpi-demo.test', 'Máy nén khí cho xưởng (49.999.999đ)', 'other',
    '[{"item_code":"EQ-100","item_name":"Máy nén khí trục vít 7.5kW","specification":"8 bar","unit":"bộ","quantity":1,"unit_price":49999999}]',
    '[{"supplier":"SUP-OFF-A","vat":0,"prices":[49999999]},{"supplier":"SUP-OFF-B","vat":0,"prices":[52000000]}]', 0, true);

  -- Route B, routine, exactly 50,000,000 VND (45,454,545 + 10% VAT): at FPI Team check
  pr4 := pg_temp.make_pr('deputy@fpi-demo.test', 'Hệ thống chiếu sáng LED nhà xưởng (50.000.000đ)', 'other',
    '[{"item_code":"EL-200","item_name":"Bộ đèn LED nhà xưởng 150W","specification":"IP65","unit":"bộ","quantity":1,"unit_price":45454545}]',
    '[{"supplier":"SUP-OFF-A","vat":10,"prices":[45454545]},{"supplier":"SUP-OFF-B","vat":10,"prices":[47000000]},{"supplier":"SUP-OFF-C","vat":10,"prices":[48500000]}]', 0, true);
  perform pg_temp.decide(pr4, 'fm@fpi-demo.test', 'approve', 'Đồng ý');

  -- Draft
  pr5 := pg_temp.make_pr('requester@fpi-demo.test', 'Văn phòng phẩm quý 1', 'other',
    '[{"item_code":"VP-01","item_name":"Giấy A4 Double A","specification":"80gsm","unit":"ram","quantity":100,"unit_price":75000}]',
    '[{"supplier":"SUP-OFF-A","vat":10,"prices":[74000]}]', -1, false);

  -- Returned to requester by the Factory Manager
  pr6 := pg_temp.make_pr('pm@fpi-demo.test', 'Dụng cụ cầm tay cho tổ bảo trì', 'other',
    '[{"item_code":"TL-01","item_name":"Bộ cờ lê 24 chi tiết","specification":"CR-V","unit":"bộ","quantity":10,"unit_price":850000}]',
    '[{"supplier":"SUP-OFF-B","vat":10,"prices":[820000]},{"supplier":"SUP-OFF-C","vat":10,"prices":[860000]}]', 0, true);
  perform pg_temp.decide(pr6, 'fm@fpi-demo.test', 'return', 'Bổ sung báo giá có thời hạn bảo hành rõ ràng / Please attach quotes with warranty terms');

  -- Rejected
  pr7 := pg_temp.make_pr('requester@fpi-demo.test', 'Ghế văn phòng cao cấp', 'other',
    '[{"item_code":"FN-01","item_name":"Ghế công thái học","specification":"lưới","unit":"cái","quantity":5,"unit_price":4500000}]',
    '[{"supplier":"SUP-OFF-A","vat":10,"prices":[4400000]},{"supplier":"SUP-OFF-C","vat":10,"prices":[4700000]}]', 0, true);
  perform pg_temp.decide(pr7, 'fm@fpi-demo.test', 'reject', 'Chưa cần thiết trong kỳ này / Not needed this period');

  -- Route S, subcontracted sewing, above 50M: approved by FM & FPI Director (basis for payments)
  pr8 := pg_temp.make_pr('pm@fpi-demo.test', 'Thuê may gia công 5.000 áo đồng phục', 'subcontract_sewing',
    '[{"item_code":"SW-01","item_name":"Công may áo đồng phục","specification":"theo mẫu DEMO-01","unit":"chiếc","quantity":5000,"unit_price":28000}]',
    '[{"supplier":"SUP-SEW-A","vat":8,"prices":[27500]},{"supplier":"SUP-CARTON-C","vat":8,"prices":[29000]},{"supplier":"SUP-OFF-C","vat":8,"prices":[30500]}]', 0, true);
  perform pg_temp.decide(pr8, 'fm@fpi-demo.test', 'approve', 'OK');
  perform pg_temp.decide(pr8, 'fpiteam@fpi-demo.test', 'approve', 'OK');
  perform pg_temp.decide(pr8, 'cfo@fpi-demo.test', 'approve', 'Approved');
  perform pg_temp.decide(pr8, 'fpidirector@fpi-demo.test', 'approve', 'Đồng ý');

  -- Payments ---------------------------------------------------------------
  -- Route S advance (sewing), 40M, approved; payment recorded by accountant, awaiting checker (Đại Phát Director)
  p1 := pg_temp.make_pay('pm@fpi-demo.test', 'Tạm ứng 30% công may gia công', 'subcontract_sewing', 'advance',
    '[{"description":"Tạm ứng 30% hợp đồng may gia công","amount":40000000}]', pr8, 'SUP-SEW-A', null, true);
  perform pg_temp.decide(p1, 'accountant@fpi-demo.test', 'confirm_review', 'Chứng từ hợp lệ');
  perform pg_temp.decide(p1, 'fm@fpi-demo.test', 'approve', 'Đồng ý');
  perform pg_temp.decide(p1, 'fpiteam@fpi-demo.test', 'approve', 'Checked');
  perform pg_temp.decide(p1, 'cfo@fpi-demo.test', 'approve', 'Approved');
  perform pg_temp.decide(p1, 'fpidirector@fpi-demo.test', 'approve', 'Đồng ý');
  v_doc := pg_temp.attach(p1, 'bank_transfer_evidence', 'Uy nhiem chi (demo)', 'accountant@fpi-demo.test');
  perform pg_temp.act_as('accountant@fpi-demo.test');
  v_rec := public.record_payment(p1, 40000000, current_date, 'bank_transfer', 'UNC-DEMO-0001', v_doc, 'Chuyển khoản tạm ứng');

  -- Route S regular (sewing), 75M, waiting for FPI Director
  p2 := pg_temp.make_pay('pm@fpi-demo.test', 'Thanh toán đợt 2 công may gia công', 'subcontract_sewing', 'regular',
    '[{"description":"Thanh toán đợt 2 theo biên bản nghiệm thu","amount":75000000}]', pr8, 'SUP-SEW-A', 'HD-0000123', true);
  perform pg_temp.decide(p2, 'accountant@fpi-demo.test', 'confirm_review', 'Đã đối chiếu hóa đơn và biên bản');
  perform pg_temp.decide(p2, 'fm@fpi-demo.test', 'approve', 'Đồng ý');

  -- Route A regular, 49,999,999 VND, waiting for Factory Accountant
  p3 := pg_temp.make_pay('requester@fpi-demo.test', 'Thanh toán sửa chữa máy dập (49.999.999đ)', 'other', 'regular',
    '[{"description":"Sửa chữa, thay thế bơm thủy lực","amount":45000000},{"description":"Vật tư phụ","amount":4999999}]', null, 'SUP-OFF-A', 'HD-0000456', true);

  -- Route B advance, exactly 50,000,000 VND, waiting for Factory Manager
  p4 := pg_temp.make_pay('deputy@fpi-demo.test', 'Tạm ứng lắp đặt đèn LED (50.000.000đ)', 'other', 'advance',
    '[{"description":"Tạm ứng 100% lắp đặt hệ thống chiếu sáng","amount":50000000}]', null, 'SUP-OFF-A', null, true);
  perform pg_temp.decide(p4, 'accountant@fpi-demo.test', 'confirm_review', 'OK');

  -- Draft payment
  p5 := pg_temp.make_pay('requester@fpi-demo.test', 'Thanh toán thép tấm SS400', 'steel', 'regular',
    '[{"description":"Thanh toán thép tấm và thép hộp theo PO-DP-2026-001","amount":38000000}]', pr1, 'SUP-STEEL-A', 'HD-0000789', false);

  -- Returned by accountant (missing GRN)
  p6 := pg_temp.make_pay('requester@fpi-demo.test', 'Thanh toán thùng carton lô 1', 'carton', 'regular',
    '[{"description":"Thùng carton lô 1","amount":22000000}]', null, 'SUP-CARTON-A', 'HD-0000999', true);
  perform pg_temp.decide(p6, 'accountant@fpi-demo.test', 'return', 'Thiếu phiếu nhập kho / Goods receipt note missing');

  -- Rejected payment (duplicate invoice of p3)
  p7 := pg_temp.make_pay('requester@fpi-demo.test', 'Thanh toán sửa chữa máy dập (trùng)', 'other', 'regular',
    '[{"description":"Sửa chữa máy dập","amount":10000000}]', null, 'SUP-OFF-A', 'HD-0000456', true);
  perform pg_temp.decide(p7, 'accountant@fpi-demo.test', 'reject', 'Trùng hóa đơn HD-0000456 / Duplicate invoice');

  -- Comments
  perform pg_temp.act_as('fm@fpi-demo.test');
  perform public.add_comment(pr3, 'Kiểm tra lại công suất máy có phù hợp xưởng 2 không? / Please confirm the capacity suits workshop 2.',
                             array[(select id from public.profiles where email = 'requester@fpi-demo.test')]);
  perform pg_temp.act_as('requester@fpi-demo.test');
  perform public.add_comment(pr3, 'Đã kiểm tra, phù hợp. / Confirmed, it fits.');
end $$;

-- Make one task overdue for the dashboard demo
update public.approval_tasks set due_at = now() - interval '6 hours', created_at = now() - interval '2 days'
where id = (select t.id from public.approval_tasks t join public.requests r on r.id = t.request_id
            where t.status = 'pending' and r.title like 'Máy nén khí%' limit 1);
select set_config('request.jwt.claims', '', false);
update public.system_settings set value = 'true'::jsonb where key = 'payment_own_purchase_only';
update public.departments d set is_active = case c.code when 'DAI_PHAT' then d.code in ('PUR','ACC','HR','PROD') else d.code = 'FPI' end
  from public.companies c where c.id = d.company_id;
