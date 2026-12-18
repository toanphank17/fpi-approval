-- FPI Approval System — core schema
-- Monetary values: VND amounts are numeric(18,0) (whole đồng); unit prices numeric(18,2); quantities numeric(18,3).
-- No floating point is used for money anywhere.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists app;      -- internal helper functions (not exposed through PostgREST)
grant usage on schema app to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Organization
-- ---------------------------------------------------------------------------
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_]{2,20}$'),
  name_vi text not null,
  name_en text not null,
  parent_company_id uuid references public.companies(id),
  company_type text not null check (company_type in ('parent','subsidiary')),
  tax_code text,
  address text,
  phone text,
  quotation_exception_enabled boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  code text not null,
  name_vi text not null,
  name_en text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, code),
  unique (id, company_id)
);

create table public.positions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  code text not null,
  name_vi text not null,
  name_en text not null,
  unique (company_id, code)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  email text not null unique,
  full_name text not null,
  phone text,
  employee_code text unique,
  is_active boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.company_memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  company_id uuid not null references public.companies(id),
  department_id uuid,
  position_id uuid references public.positions(id),
  is_primary boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (department_id, company_id) references public.departments(id, company_id)
);
create unique index company_memberships_unique on public.company_memberships
  (user_id, company_id, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index on public.company_memberships (company_id);

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z_]{2,40}$'),
  name_vi text not null,
  name_en text not null,
  description text,
  is_administrative boolean not null default false,
  is_system boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.permissions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  description text not null,
  category text not null
);

create table public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

-- A role is granted to a user within a company scope (null = all companies) and optionally a department scope.
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  role_id uuid not null references public.roles(id),
  company_id uuid references public.companies(id),
  department_id uuid references public.departments(id),
  granted_by uuid references public.profiles(id),
  granted_at timestamptz not null default now(),
  is_active boolean not null default true
);
create unique index user_roles_unique on public.user_roles
  (user_id, role_id, coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid),
   coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index on public.user_roles (user_id) where is_active;
create index on public.user_roles (role_id, company_id) where is_active;

create table public.user_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  locale text not null default 'vi' check (locale in ('vi','en')),
  email_notifications boolean not null default true,
  sidebar_collapsed boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.saved_filters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  scope text not null check (scope in ('requests','inbox')),
  name text not null check (char_length(name) between 1 and 80),
  filters jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, scope, name)
);

create table public.system_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Workflow configuration
-- ---------------------------------------------------------------------------
create table public.workflow_templates (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  request_type text not null check (request_type in ('purchase','payment')),
  route_code text not null check (route_code in ('S','A','B')),
  name_vi text not null,
  name_en text not null,
  unique (request_type, route_code)
);

create table public.workflow_versions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.workflow_templates(id),
  version_no int not null check (version_no > 0),
  status text not null default 'draft' check (status in ('draft','active','retired')),
  post_review_enabled boolean not null default true,
  post_review_role_id uuid references public.roles(id),
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid references public.profiles(id),
  unique (template_id, version_no)
);
create unique index workflow_versions_one_active on public.workflow_versions (template_id) where status = 'active';

create table public.workflow_stages (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.workflow_versions(id),
  stage_key text not null check (stage_key ~ '^[a-z_]{2,40}$'),
  seq int not null check (seq >= 0),
  name_vi text not null,
  name_en text not null,
  stage_kind text not null check (stage_kind in ('submission','review','approval')),
  is_enabled boolean not null default true,
  assignment_type text not null check (assignment_type in ('requester','role','user')),
  assignee_role_id uuid references public.roles(id),
  assignee_user_id uuid references public.profiles(id),
  -- which company the role must be held in: the request company, or a fixed company (e.g. FPI parent)
  assignment_company text not null default 'request' check (assignment_company in ('request','parent','any')),
  allowed_actions text[] not null default '{}',
  sla_hours int check (sla_hours is null or sla_hours > 0),
  notify_on_assign boolean not null default true,
  completion_rule text not null default 'any_one' check (completion_rule in ('any_one')),
  unique (version_id, seq),
  unique (version_id, stage_key),
  check (
    (assignment_type = 'requester' and assignee_role_id is null and assignee_user_id is null) or
    (assignment_type = 'role' and assignee_role_id is not null) or
    (assignment_type = 'user' and assignee_user_id is not null)
  ),
  check (allowed_actions <@ array['save_draft','submit','approve','return','reject','comment','upload','confirm_review']::text[]),
  check ((stage_kind = 'submission') = (seq = 0))
);

create table public.workflow_transitions (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.workflow_versions(id),
  from_stage_id uuid not null references public.workflow_stages(id),
  action text not null check (action in ('approve','return','reject')),
  to_stage_id uuid references public.workflow_stages(id),   -- null on approve = workflow complete; null on reject = terminate
  is_default boolean not null default false,
  unique (from_stage_id, action, to_stage_id)
);

create table public.workflow_stage_permissions (
  id uuid primary key default gen_random_uuid(),
  stage_id uuid not null references public.workflow_stages(id),
  party text not null check (party in ('assignee','requester')),
  permission text not null check (permission in ('edit','upload','replace_unlocked_file','download','approve','return','reject','comment')),
  unique (stage_id, party, permission)
);

create table public.workflow_field_permissions (
  id uuid primary key default gen_random_uuid(),
  stage_id uuid not null references public.workflow_stages(id),
  party text not null check (party in ('assignee','requester')),
  field_key text not null,
  unique (stage_id, party, field_key)
);

create table public.document_categories (
  code text primary key check (code ~ '^[a-z_]{2,40}$'),
  name_vi text not null,
  name_en text not null,
  sort_order int not null default 0
);

create table public.workflow_document_requirements (
  id uuid primary key default gen_random_uuid(),
  request_type text not null check (request_type in ('purchase','payment')),
  category text not null references public.document_categories(code),
  -- when to enforce: at submission (stage_key 'submission') or before a specific approval stage completes
  stage_key text not null default 'submission',
  is_required boolean not null default true,
  -- optional conditions: payment_type list, classification list, min_amount
  condition jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  unique (request_type, category, stage_key)
);

create table public.approval_rules (
  id uuid primary key default gen_random_uuid(),
  request_type text not null check (request_type in ('purchase','payment')),
  priority int not null,
  name text not null,
  classifications text[],            -- null = any
  min_amount numeric(18,0),          -- inclusive, null = no lower bound
  max_amount numeric(18,0),          -- exclusive, null = no upper bound
  template_id uuid not null references public.workflow_templates(id),
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  unique (request_type, priority),
  check (min_amount is null or max_amount is null or min_amount < max_amount)
);

-- ---------------------------------------------------------------------------
-- Requests
-- ---------------------------------------------------------------------------
create table public.request_counters (
  request_type text not null,
  counter_date date not null,
  last_no int not null default 0,
  primary key (request_type, counter_date)
);

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  request_type text not null check (request_type in ('purchase','payment')),
  request_no text not null unique,
  title text not null check (char_length(title) between 3 and 200),
  company_id uuid not null references public.companies(id),
  department_id uuid not null,
  requester_id uuid not null references public.profiles(id),
  classification text not null default 'other' check (classification in ('steel','carton','subcontract_sewing','other')),
  status text not null default 'draft' check (status in
    ('draft','submitted','in_review','pending_approval','returned','approved','rejected','in_execution','completed','archived')),
  route_code text check (route_code in ('S','A','B')),
  total_amount numeric(18,0) not null default 0 check (total_amount >= 0),
  current_revision int not null default 0,
  lock_version int not null default 1,
  active_instance_id uuid,
  duplicated_from uuid references public.requests(id),
  request_date date not null default (now() at time zone 'Asia/Ho_Chi_Minh')::date,
  submitted_at timestamptz,
  approved_at timestamptz,
  rejected_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (department_id, company_id) references public.departments(id, company_id)
);
create index on public.requests (company_id, status);
create index on public.requests (requester_id);
create index on public.requests (request_type, created_at desc);
create index requests_search_idx on public.requests using gin (to_tsvector('simple', request_no || ' ' || title));

create table public.request_revisions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id),
  revision_no int not null check (revision_no > 0),
  snapshot jsonb not null,
  content_hash text not null,
  changed_fields text[] not null default '{}',
  sensitive_changed boolean not null default false,
  reason text not null check (reason in ('submit','resubmit','stage_edit')),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (request_id, revision_no)
);

create table public.purchase_requests (
  request_id uuid primary key references public.requests(id),
  required_delivery_date date,
  delivery_location text,
  purpose text,
  estimated_total numeric(18,0) not null default 0,
  selected_quotation_id uuid,
  selection_reason text,
  quotation_confirmed_at timestamptz,
  quotation_confirmed_by uuid references public.profiles(id),
  quotation_exception boolean not null default false,
  quotation_exception_reason text,
  po_reference text,
  execution_recorded_at timestamptz,
  execution_recorded_by uuid references public.profiles(id)
);

create table public.purchase_request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.purchase_requests(request_id) on delete cascade,
  line_no int not null check (line_no > 0),
  item_code text,
  item_name text not null check (char_length(item_name) between 1 and 300),
  specification text,
  unit text not null check (char_length(unit) between 1 and 30),
  quantity numeric(18,3) not null check (quantity > 0),
  unit_price numeric(18,2) not null default 0 check (unit_price >= 0),
  subtotal numeric(18,0) generated always as (round(quantity * unit_price, 0)) stored,
  notes text,
  unique (request_id, line_no) deferrable initially deferred
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  code text not null,
  name text not null,
  tax_code text,
  contact_name text,
  phone text,
  email text,
  address text,
  bank_account_no text,
  bank_name text,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (company_id, code)
);

create table public.supplier_quotations (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.purchase_requests(request_id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id),
  quotation_ref text,
  quotation_date date,
  contact_info text,
  delivery_lead_time text,
  payment_terms text,
  warranty text,
  freight_cost numeric(18,0) not null default 0 check (freight_cost >= 0),
  other_cost numeric(18,0) not null default 0 check (other_cost >= 0),
  vat_rate numeric(5,2) not null default 10 check (vat_rate >= 0 and vat_rate <= 100),
  is_comparable boolean not null default true,
  subtotal numeric(18,0) not null default 0,
  vat_amount numeric(18,0) not null default 0,
  total_payable numeric(18,0) not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  unique (request_id, supplier_id)
);
alter table public.purchase_requests add constraint purchase_requests_selected_fk
  foreign key (selected_quotation_id) references public.supplier_quotations(id) on delete set null;

create table public.supplier_quotation_items (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.supplier_quotations(id) on delete cascade,
  pr_item_id uuid not null references public.purchase_request_items(id) on delete cascade,
  quantity numeric(18,3) not null check (quantity > 0),
  unit_price numeric(18,2) not null check (unit_price >= 0),
  subtotal numeric(18,0) generated always as (round(quantity * unit_price, 0)) stored,
  unique (quotation_id, pr_item_id)
);

create table public.payment_requests (
  request_id uuid primary key references public.requests(id),
  related_purchase_request_id uuid references public.requests(id),
  po_reference text,
  grn_reference text,
  invoice_no text,
  invoice_date date,
  payment_purpose text,
  payment_type text not null default 'regular' check (payment_type in ('regular','advance')),
  payment_due_date date,
  payment_method text not null default 'bank_transfer' check (payment_method in ('bank_transfer','cash')),
  beneficiary_name text,
  bank_account_no text,
  bank_name text,
  supplier_id uuid references public.suppliers(id),
  accounting_note text
);
create index on public.payment_requests (related_purchase_request_id);
create index on public.payment_requests (invoice_no) where invoice_no is not null;

create table public.payment_request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.payment_requests(request_id) on delete cascade,
  line_no int not null check (line_no > 0),
  description text not null check (char_length(description) between 1 and 500),
  amount numeric(18,0) not null check (amount > 0),
  notes text,
  unique (request_id, line_no) deferrable initially deferred
);

create table public.request_relationships (
  id uuid primary key default gen_random_uuid(),
  from_request_id uuid not null references public.requests(id),
  to_request_id uuid not null references public.requests(id),
  relation_type text not null check (relation_type in ('payment_for_purchase','duplicated_from')),
  created_at timestamptz not null default now(),
  unique (from_request_id, to_request_id, relation_type),
  check (from_request_id <> to_request_id)
);

-- ---------------------------------------------------------------------------
-- Approval runtime
-- ---------------------------------------------------------------------------
create table public.workflow_instances (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id),
  workflow_version_id uuid not null references public.workflow_versions(id),
  route_code text not null check (route_code in ('S','A','B')),
  status text not null default 'active' check (status in ('active','completed','rejected','superseded')),
  current_stage_id uuid references public.workflow_stages(id),
  started_revision int not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index workflow_instances_one_active on public.workflow_instances (request_id) where status = 'active';
alter table public.requests add constraint requests_active_instance_fk foreign key (active_instance_id) references public.workflow_instances(id);

create table public.approval_tasks (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.workflow_instances(id),
  request_id uuid not null references public.requests(id),
  stage_id uuid not null references public.workflow_stages(id),
  seq int not null,
  revision_no int not null,
  assignee_role_id uuid references public.roles(id),
  assignee_user_id uuid references public.profiles(id),
  assignee_company_id uuid references public.companies(id),
  status text not null default 'pending' check (status in ('pending','approved','returned','rejected','invalidated','superseded')),
  is_valid boolean not null default true,
  due_at timestamptz,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by uuid references public.profiles(id),
  decision_comment text,
  invalidated_at timestamptz,
  invalidated_reason text
);
-- Sequential engine: at most ONE pending task per workflow instance (concurrency guard).
create unique index approval_tasks_one_pending on public.approval_tasks (instance_id) where status = 'pending';
create index on public.approval_tasks (request_id);
create index on public.approval_tasks (status, assignee_role_id, assignee_company_id);
create index on public.approval_tasks (assignee_user_id) where status = 'pending';

create table public.approval_actions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id),
  task_id uuid references public.approval_tasks(id),
  instance_id uuid references public.workflow_instances(id),
  stage_id uuid references public.workflow_stages(id),
  actor_id uuid not null references public.profiles(id),
  action text not null check (action in ('submit','resubmit','approve','return','reject','confirm_review','complete_post_review')),
  revision_no int not null,
  comment text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index on public.approval_actions (request_id, created_at);

create table public.return_actions (
  id uuid primary key default gen_random_uuid(),
  approval_action_id uuid not null references public.approval_actions(id),
  request_id uuid not null references public.requests(id),
  from_stage_id uuid not null references public.workflow_stages(id),
  to_stage_id uuid not null references public.workflow_stages(id),
  reason text not null check (char_length(btrim(reason)) >= 3),
  created_at timestamptz not null default now()
);

create table public.post_reviews (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id),
  instance_id uuid not null references public.workflow_instances(id),
  reviewer_role_id uuid references public.roles(id),
  reviewer_company_id uuid references public.companies(id),
  status text not null default 'pending' check (status in ('pending','ok','exception')),
  result_note text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  due_at timestamptz
);
create unique index post_reviews_one_per_instance on public.post_reviews (instance_id);

create table public.payment_records (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.payment_requests(request_id),
  amount numeric(18,0) not null check (amount > 0),
  paid_at date not null,
  method text not null check (method in ('bank_transfer','cash')),
  bank_reference text,
  evidence_document_id uuid,
  status text not null default 'recorded' check (status in ('recorded','confirmed','voided')),
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now(),
  confirmed_by uuid references public.profiles(id),
  confirmed_at timestamptz,
  note text,
  check (confirmed_by is null or confirmed_by <> recorded_by)   -- maker-checker
);

-- ---------------------------------------------------------------------------
-- Documents
-- ---------------------------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id),
  category text not null references public.document_categories(code),
  title text not null,
  current_version_no int not null default 0,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  is_removed boolean not null default false
);
create index on public.documents (request_id);

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id),
  request_id uuid not null references public.requests(id),
  request_revision int not null,
  version_no int not null check (version_no > 0),
  category text not null references public.document_categories(code),
  original_filename text not null check (char_length(original_filename) between 1 and 255),
  storage_bucket text not null default 'request-documents',
  storage_path text not null unique,
  mime_type text not null check (mime_type in (
    'application/pdf','image/jpeg','image/png',
    'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  file_size bigint not null check (file_size > 0 and file_size <= 26214400),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid not null references public.profiles(id),
  uploaded_at timestamptz not null default now(),
  stage_key text,
  is_locked boolean not null default false,
  status text not null default 'pending' check (status in ('pending','active','superseded','rejected')),
  unique (document_id, version_no)
);
create index on public.document_versions (request_id);
alter table public.payment_records add constraint payment_records_evidence_fk
  foreign key (evidence_document_id) references public.documents(id);

-- ---------------------------------------------------------------------------
-- Communication & audit
-- ---------------------------------------------------------------------------
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id),
  author_id uuid not null references public.profiles(id),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  mentions uuid[] not null default '{}',
  revision_no int not null,
  created_at timestamptz not null default now()
);
create index on public.comments (request_id, created_at);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  request_id uuid references public.requests(id),
  event_type text not null,
  params jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);
create index on public.notifications (user_id) where read_at is null;

create table public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid references public.profiles(id),
  recipient_email text not null,
  locale text not null check (locale in ('vi','en')),
  event_type text not null,
  request_id uuid references public.requests(id),
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','dead','suppressed')),
  retry_count int not null default 0,
  max_retries int not null default 5,
  next_attempt_at timestamptz not null default now(),
  idempotency_key text not null unique,
  last_error text,
  provider text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  locked_at timestamptz
);
create index on public.email_outbox (status, next_attempt_at);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  request_id uuid,
  request_revision int,
  stage_key text,
  old_values jsonb,
  new_values jsonb,
  correlation_id uuid,
  metadata jsonb not null default '{}'::jsonb
);
create index on public.audit_logs (request_id, occurred_at);
create index on public.audit_logs (occurred_at desc);
create index on public.audit_logs (actor_id, occurred_at desc);

create table public.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (bucket, window_start)
);

create table public.verification_tokens (
  token text primary key default encode(extensions.gen_random_bytes(18), 'hex'),
  request_id uuid not null references public.requests(id),
  revision_no int not null,
  created_at timestamptz not null default now(),
  unique (request_id, revision_no)
);

-- updated_at helper
create or replace function app.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger trg_companies_touch before update on public.companies for each row execute function app.touch_updated_at();
create trigger trg_profiles_touch before update on public.profiles for each row execute function app.touch_updated_at();
create trigger trg_requests_touch before update on public.requests for each row execute function app.touch_updated_at();
