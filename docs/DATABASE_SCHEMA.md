# Database schema

Postgres 17 (Supabase). Schema `public` holds data and the RPC API; schema `app` holds internal helpers (not exposed).
Money: `numeric(18,0)` VND for totals, `numeric(18,2)` unit prices, `numeric(18,3)` quantities.

## Organisation & access
| Table | Purpose / key constraints |
|---|---|
| `companies` | FPI (parent) and Đại Phát (subsidiary); legal names, tax code, `quotation_exception_enabled` |
| `departments`, `positions` | per company; `(id, company_id)` unique so memberships cannot mix companies |
| `profiles` | 1:1 with `auth.users`; `is_active`, `is_demo` |
| `company_memberships` | user ↔ company/department/position, one primary |
| `roles`, `permissions`, `role_permissions` | 13 roles, 16 permissions; `roles.is_administrative` |
| `user_roles` | role grants scoped to company/department (null = all); no self-grant (RPC) |
| `user_preferences`, `saved_filters` | language, email opt-out, saved list filters |
| `system_settings` | threshold, quotation minimums, self-approval, email amount |

## Workflow configuration
| Table | Purpose |
|---|---|
| `workflow_templates` | PR_S, PR_A, PR_B, PAY_S, PAY_A, PAY_B |
| `workflow_versions` | draft → active → retired; **published versions are immutable** (trigger) |
| `workflow_stages` | seq, kind (submission/review/approval), role, company (request/parent/any), allowed actions, SLA, enabled |
| `workflow_transitions` | return/reject targets |
| `workflow_stage_permissions`, `workflow_field_permissions` | per-party abilities and editable fields (sensitive fields cannot be granted to approvers) |
| `workflow_document_requirements` | document checklist with conditions (payment type, classification, amount, quotation exception) |
| `approval_rules` | routing rules by type, classification and amount band, priority ordered |

## Requests
| Table | Purpose |
|---|---|
| `requests` | common header: number, type, company, department, requester, classification, status, route, total, revision, `lock_version` |
| `request_counters` | daily numbering per type |
| `request_revisions` | append-only snapshots with content hash, changed fields, sensitive-change flag |
| `purchase_requests`, `purchase_request_items` | ĐNMH details; selected quotation, confirmation, exception, PO |
| `suppliers`, `supplier_quotations`, `supplier_quotation_items` | per-company suppliers; computed subtotal/VAT/total |
| `payment_requests`, `payment_request_items` | ĐNTT details; related ĐNMH, invoice, beneficiary |
| `request_relationships` | payment → purchase links |
| `workflow_instances` | one active per request, bound to a version |
| `approval_tasks` | one pending per instance (unique partial index); `is_valid` false after a return |
| `approval_actions` | append-only decisions, unique idempotency key |
| `return_actions` | append-only return records |
| `post_reviews`, `payment_records` | post-review; maker–checker (`confirmed_by <> recorded_by`) |
| `documents`, `document_versions` | versions with SHA-256, MIME whitelist, ≤ 25 MB, lock; locked versions immutable |
| `comments`, `notifications`, `email_outbox` | discussion, in-app and email delivery queue |
| `audit_logs` | append-only (trigger blocks update/delete even for the owner; service role has no write grant) |
| `verification_tokens` | 36-hex random token per approved revision (QR) |
| `rate_limits` | fixed-window counters for sign-in and decisions |

## Main functions (RPC)
`create_request`, `save_purchase_request`, `save_quotation`, `delete_quotation`, `confirm_supplier_selection`,
`set_quotation_exception`, `save_payment_request`, `submission_check`, `submit_request`, `act_on_task`,
`record_purchase_execution`, `record_payment`, `confirm_payment`, `void_payment_record`, `complete_post_review`,
`add_comment`, `duplicate_request`, `prepare_document_upload`, `finalize_document_upload` (service role),
`remove_document`, `my_inbox`, `my_permissions`, `my_edit_context`, `document_checklist`, `request_flags`,
`purchase_payment_summary`, `preview_route`, `verify_document` (anon), `admin_*` (organisation, users, roles,
workflows, rules, settings), `claim_email_batch` / `complete_email` / `enqueue_overdue_notifications` (service role),
`log_pdf_export`, `log_document_download`, `log_report_export`.

Errors are raised as `FPI:<CODE>` with a detail and translated in the UI (`src/messages/*`, `errors`).
