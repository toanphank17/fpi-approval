-- Reference data required in every environment: organisation, roles, permissions, document categories,
-- workflow templates (version 1) and routing rules. No employees or approval assignments are hardcoded.

insert into public.companies(code, name_vi, name_en, company_type) values
  ('FPI', 'Công ty FPI', 'FPI Company', 'parent');
insert into public.companies(code, name_vi, name_en, company_type, parent_company_id)
  select 'DAI_PHAT', 'Công ty Trách nhiệm hữu hạn Sản xuất Thương mại Quốc tế Đại Phát', 'Dai Phat International Trade Production Co., Ltd', 'subsidiary', id from public.companies where code = 'FPI';

insert into public.roles(code, name_vi, name_en, is_administrative) values
  ('super_admin', 'Quản trị hệ thống cấp cao', 'Super Admin', true),
  ('admin', 'Quản trị viên', 'Admin', true),
  ('requester', 'Người đề nghị', 'Requester', false),
  ('deputy_director', 'Phó giám đốc công ty', 'Deputy Director', false),
  ('factory_accountant', 'Kế toán nhà máy', 'Factory Accountant', false),
  ('factory_manager', 'Giám đốc nhà máy', 'Factory Manager', false),
  ('fpi_team', 'FPI Team / Kiểm soát tài chính', 'FPI Team / Financial Controller', false),
  ('fpi_director', 'Giám đốc FPI', 'FPI Director', false),
  ('dp_director', 'Giám đốc Đại Phát', 'Đại Phát Director', false),
  ('storekeeper', 'Thủ kho', 'Storekeeper', false),
  ('quality_control', 'Kiểm soát chất lượng', 'Quality Control', false),
  ('viewer', 'Người xem', 'Viewer', false),
  ('auditor', 'Kiểm toán', 'Auditor', false);

insert into public.permissions(code, category, description) values
  ('request.create', 'request', 'Create purchase and payment requests'),
  ('request.view_company', 'request', 'View requests of the scoped company/department'),
  ('request.view_all', 'request', 'View requests of all companies'),
  ('request.comment', 'request', 'Comment on visible requests'),
  ('request.export', 'report', 'Export authorised reports to Excel/CSV'),
  ('supplier.manage', 'purchasing', 'Create and edit suppliers'),
  ('purchase.record_execution', 'purchasing', 'Record PO issuance / execution of an approved purchase'),
  ('payment.record', 'finance', 'Record payment execution (maker)'),
  ('payment.confirm', 'finance', 'Confirm payment execution (checker)'),
  ('post_review.perform', 'finance', 'Perform FPI post-review'),
  ('audit.view', 'audit', 'View audit logs'),
  ('admin.users', 'admin', 'Manage users, memberships and role assignments'),
  ('admin.roles_admin', 'admin', 'Grant administrative roles'),
  ('admin.org', 'admin', 'Manage companies, departments and positions'),
  ('admin.workflow', 'admin', 'Manage workflow versions and approval rules'),
  ('admin.settings', 'admin', 'Manage system settings and view the email outbox');

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id from (values
  ('super_admin', array['admin.users','admin.roles_admin','admin.org','admin.workflow','admin.settings','audit.view']),
  ('admin', array['admin.users','admin.org']),
  ('requester', array['request.create','request.comment']),
  ('deputy_director', array['request.create','request.view_company','request.comment','supplier.manage','purchase.record_execution','request.export']),
  ('factory_accountant', array['request.create','request.view_company','request.comment','supplier.manage','payment.record','request.export']),
  ('factory_manager', array['request.view_company','request.comment','request.export']),
  ('fpi_team', array['request.view_all','request.comment','post_review.perform','request.export']),
  ('fpi_director', array['request.view_all','request.comment','request.export']),
  ('dp_director', array['request.view_company','request.comment','payment.confirm','request.export']),
  ('storekeeper', array['request.view_company','request.comment','purchase.record_execution']),
  ('quality_control', array['request.view_company','request.comment']),
  ('viewer', array['request.view_company']),
  ('auditor', array['request.view_all','audit.view','request.export'])
) m(role_code, perms)
join public.roles r on r.code = m.role_code
join public.permissions p on p.code = any(m.perms);

insert into public.document_categories(code, name_vi, name_en, sort_order) values
  ('purchase_request', 'Đề nghị mua hàng', 'Purchase request', 10),
  ('supplier_quotation', 'Báo giá nhà cung cấp', 'Supplier quotation', 20),
  ('contract', 'Hợp đồng', 'Contract', 30),
  ('purchase_order', 'Đơn đặt hàng (PO)', 'Purchase order', 40),
  ('vat_invoice', 'Hóa đơn VAT', 'VAT invoice', 50),
  ('goods_receipt_note', 'Phiếu nhập kho', 'Goods receipt note', 60),
  ('delivery_record', 'Biên bản giao nhận', 'Delivery record', 70),
  ('acceptance_record', 'Biên bản nghiệm thu', 'Acceptance record', 80),
  ('supplier_payment_request', 'Yêu cầu thanh toán của NCC', 'Supplier payment request', 90),
  ('advance_payment', 'Chứng từ tạm ứng', 'Advance payment document', 100),
  ('import_documents', 'Bộ chứng từ nhập khẩu', 'Import documents', 110),
  ('bank_transfer_evidence', 'Ủy nhiệm chi / Báo nợ', 'Bank transfer evidence', 120),
  ('other', 'Chứng từ khác', 'Other supporting documents', 200);

insert into public.system_settings(key, value, description) values
  ('routine_threshold_vnd', '50000000', 'Quotation-count threshold (VND, VAT inclusive). Keep aligned with approval_rules.'),
  ('min_quotations_below', '2', 'Minimum comparable quotations below the threshold'),
  ('min_quotations_at_or_above', '3', 'Minimum comparable quotations at or above the threshold'),
  ('allow_self_approval', 'false', 'Whether a requester may approve their own request (maker-checker; keep false)'),
  ('email_include_amount', 'true', 'Include the request amount in notification emails');

-- ---------------------------------------------------------------------------
-- Workflow templates, version 1
-- ---------------------------------------------------------------------------
do $$
declare
  v_tpl uuid; v_ver uuid; v_sid uuid; v_sub uuid; st jsonb; v_seq int; v_role uuid;
  v_fpi_team uuid := (select id from public.roles where code = 'fpi_team');
  defs jsonb := '[
    {"code":"PR_S","type":"purchase","route":"S","vi":"Mua hàng - Tuyến S (nhóm đặc biệt)","en":"Purchase - Route S (special)","post":true,
     "stages":["preliminary_check","factory_manager","fpi_director"]},
    {"code":"PR_A","type":"purchase","route":"A","vi":"Mua hàng - Tuyến A (dưới 50 triệu)","en":"Purchase - Route A (< 50M)","post":true,
     "stages":["preliminary_check","factory_manager"]},
    {"code":"PR_B","type":"purchase","route":"B","vi":"Mua hàng - Tuyến B (từ 50 triệu)","en":"Purchase - Route B (>= 50M)","post":false,
     "stages":["preliminary_check","factory_manager","fpi_team_check","dp_director"]},
    {"code":"PAY_S","type":"payment","route":"S","vi":"Thanh toán - Tuyến S (nhóm đặc biệt)","en":"Payment - Route S (special)","post":true,
     "stages":["accountant_verification","factory_manager","fpi_director"]},
    {"code":"PAY_A","type":"payment","route":"A","vi":"Thanh toán - Tuyến A (dưới 50 triệu)","en":"Payment - Route A (< 50M)","post":true,
     "stages":["accountant_verification","factory_manager"]},
    {"code":"PAY_B","type":"payment","route":"B","vi":"Thanh toán - Tuyến B (từ 50 triệu)","en":"Payment - Route B (>= 50M)","post":false,
     "stages":["accountant_verification","factory_manager","fpi_team_check","dp_director"]}
  ]';
  stage_defs jsonb := '{
    "preliminary_check": {"vi":"Kiểm tra tồn kho & nhu cầu","en":"Stock & need check","kind":"review","role":"deputy_director","company":"request","sla":24,"enabled":false},
    "accountant_verification": {"vi":"Kế toán nhà máy kiểm tra chứng từ","en":"Factory Accountant verification","kind":"review","role":"factory_accountant","company":"request","sla":8,"enabled":true},
    "factory_manager": {"vi":"Giám đốc nhà máy phê duyệt","en":"Factory Manager approval","kind":"approval","role":"factory_manager","company":"request","sla":24,"enabled":true},
    "fpi_team_check": {"vi":"FPI Team kiểm tra","en":"FPI Team check","kind":"review","role":"fpi_team","company":"parent","sla":48,"enabled":true},
    "fpi_director": {"vi":"Giám đốc FPI phê duyệt","en":"FPI Director approval","kind":"approval","role":"fpi_director","company":"parent","sla":24,"enabled":true},
    "dp_director": {"vi":"Giám đốc Đại Phát phê duyệt","en":"Đại Phát Director approval","kind":"approval","role":"dp_director","company":"request","sla":24,"enabled":true}
  }';
  d jsonb; k text; sd jsonb; f text;
begin
  for d in select * from jsonb_array_elements(defs) loop
    insert into public.workflow_templates(code, request_type, route_code, name_vi, name_en)
    values (d->>'code', d->>'type', d->>'route', d->>'vi', d->>'en') returning id into v_tpl;
    insert into public.workflow_versions(template_id, version_no, status, post_review_enabled, post_review_role_id, notes)
    values (v_tpl, 1, 'draft', (d->>'post')::boolean, case when (d->>'post')::boolean then v_fpi_team end, 'Initial version from SOP-PUR-01 / SOP-PAY-01 v3.0')
    returning id into v_ver;

    insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, assignment_type, allowed_actions)
    values (v_ver, 'submission', 0, 'Người đề nghị lập & gửi', 'Requester prepares & submits', 'submission', 'requester',
            array['save_draft','submit','comment','upload'])
    returning id into v_sub;
    insert into public.workflow_stage_permissions(stage_id, party, permission)
      select v_sub, 'requester', p from unnest(array['edit','upload','replace_unlocked_file','download','comment']) p;
    foreach f in array app.all_fields(d->>'type') loop
      insert into public.workflow_field_permissions(stage_id, party, field_key) values (v_sub, 'requester', f);
    end loop;

    v_seq := 0;
    for k in select jsonb_array_elements_text(d->'stages') loop
      v_seq := v_seq + 1;
      sd := stage_defs->k;
      select id into v_role from public.roles where code = sd->>'role';
      insert into public.workflow_stages(version_id, stage_key, seq, name_vi, name_en, stage_kind, is_enabled, assignment_type,
                                         assignee_role_id, assignment_company, allowed_actions, sla_hours)
      values (v_ver, k, v_seq * 10, sd->>'vi', sd->>'en', sd->>'kind', (sd->>'enabled')::boolean, 'role', v_role, sd->>'company',
              case when sd->>'kind' = 'review' then array['confirm_review','return','reject','comment','upload']
                   else array['approve','return','reject','comment'] end,
              (sd->>'sla')::int)
      returning id into v_sid;
      insert into public.workflow_stage_permissions(stage_id, party, permission)
        select v_sid, 'assignee', p from unnest(array['approve','return','reject','comment','download']) p;
      if k = 'accountant_verification' then
        insert into public.workflow_stage_permissions(stage_id, party, permission) values (v_sid, 'assignee', 'upload'), (v_sid, 'assignee', 'edit');
        insert into public.workflow_field_permissions(stage_id, party, field_key)
          values (v_sid, 'assignee', 'po_reference'), (v_sid, 'assignee', 'grn_reference');
      end if;
      -- any stage may also return directly to the requester for correction
      insert into public.workflow_transitions(version_id, from_stage_id, action, to_stage_id, is_default)
        values (v_ver, v_sid, 'return', v_sub, false), (v_ver, v_sid, 'reject', null, true);
    end loop;
    update public.workflow_versions set status = 'active', published_at = now() where id = v_ver;
  end loop;
end $$;

insert into public.approval_rules(request_type, priority, name, classifications, min_amount, max_amount, template_id)
select t.request_type, x.priority, x.name, x.cls, x.min_amount, x.max_amount, t.id
from (values
  ('S', 10, 'Special category (any amount)', array['steel','carton','subcontract_sewing'], null::numeric, null::numeric),
  ('A', 20, 'Routine below VND 50,000,000', array['other'], null, 50000000),
  ('B', 30, 'Routine at or above VND 50,000,000', array['other'], 50000000, null)
) x(route, priority, name, cls, min_amount, max_amount)
join public.workflow_templates t on t.route_code = x.route;

-- organisation admin helpers
create or replace function public.admin_upsert_department(p_company uuid, p_id uuid, p_code text, p_name_vi text, p_name_en text, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id;
begin
  perform app.require_perm('admin.org');
  if v is null then
    insert into public.departments(company_id, code, name_vi, name_en, is_active)
    values (p_company, upper(btrim(p_code)), btrim(p_name_vi), btrim(p_name_en), coalesce(p_active, true)) returning id into v;
  else
    update public.departments set code = upper(btrim(p_code)), name_vi = btrim(p_name_vi), name_en = btrim(p_name_en),
      is_active = coalesce(p_active, true) where id = v and company_id = p_company;
    if not found then perform app.err('NOT_FOUND'); end if;
  end if;
  return v;
end $$;

create or replace function public.admin_update_company(p_company uuid, p_name_vi text, p_name_en text, p_tax_code text, p_address text, p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_perm('admin.org');
  update public.companies set name_vi = btrim(p_name_vi), name_en = btrim(p_name_en), tax_code = nullif(btrim(p_tax_code),''),
    address = nullif(btrim(p_address),''), phone = nullif(btrim(p_phone),'') where id = p_company;
end $$;

create or replace function public.admin_upsert_position(p_company uuid, p_id uuid, p_code text, p_name_vi text, p_name_en text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id;
begin
  perform app.require_perm('admin.org');
  if v is null then
    insert into public.positions(company_id, code, name_vi, name_en) values (p_company, upper(btrim(p_code)), btrim(p_name_vi), btrim(p_name_en))
    returning id into v;
  else
    update public.positions set code = upper(btrim(p_code)), name_vi = btrim(p_name_vi), name_en = btrim(p_name_en) where id = v;
  end if;
  return v;
end $$;
