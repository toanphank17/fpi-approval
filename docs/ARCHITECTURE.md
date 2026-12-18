# Architecture

## Shape

A **modular monolith**: one Next.js application and one Postgres database. All business rules that protect money
(routing, who may act, field locking, invalidation, maker–checker, audit) live **in the database** as
`SECURITY DEFINER` functions with `search_path = ''`. The web tier validates input (Zod), renders UI and calls those
functions with the user's own session, so the same rules apply to every client – UI, scripts or a future mobile app.

```
Browser ──HTTPS──> Next.js (Vercel)
                    ├─ proxy.ts ............ session refresh, redirect to /login
                    ├─ Server Components ... read via Supabase (user JWT → RLS)
                    ├─ Server Actions ...... zod → supabase.rpc(...) (user JWT)
                    ├─ Route handlers ...... PDF, CSV, document download, cron
                    └─ service-role client . invitations, signed upload URLs, upload verification, email worker
                                   │
                                   ▼
                    Supabase ── Postgres (schema public + app) ── Storage (private bucket) ── Auth
```

### Source layout

| Path | Contents |
|---|---|
| `supabase/migrations/` | `0100` schema · `0200` helpers (permissions, audit, notify, routing) · `0300` request editing & validation · `0400` workflow engine · `0500` documents & admin · `0600` reference data (roles, templates, rules) · `0700` document checklist · `0900` RLS, grants, storage · `0950` access logging |
| `supabase/seed.sql` | demo users and 15 demo requests covering every route and state |
| `src/server/` | session & permissions, queries, request bundle, server actions, email, PDF |
| `src/app/(app)/` | authenticated pages; `src/app/api/` route handlers; `src/app/verify/` public QR check |
| `src/components/` | UI kit, shell, request detail, editors, admin |
| `src/lib/domain/` | money (BigInt VND), VND-in-words (VI/EN), date formatting (Asia/Ho_Chi_Minh) |
| `src/messages/` | `vi.ts` (source of truth, typed) and `en.ts` |

## Request lifecycle

```
draft ──submit──> in_review / pending_approval ──approve…──> approved ──execution──> in_execution ──post-review──> completed
  ▲                     │  return (to an earlier stage)            │
  └──── returned <──────┘  reject ──> rejected (terminal)          └─ (templates without post-review complete directly)
```

* **Numbering** `ĐNMH_YY/MM/DD_NN` / `ĐNTT_…`, per type per day (Vietnam time), assigned at creation.
* **Revisions**: every submission snapshots the request (`request_revisions.snapshot` + SHA-256 content hash). Approvals
  reference the revision they approved.
* **Workflow instances** bind a request to one *published* workflow version. Publishing a new version never changes
  running requests. On resubmission the route is recalculated; if the template changes, the old instance is superseded.
* **Tasks**: exactly one pending task per instance (unique partial index) – the concurrency guard. `act_on_task` locks the
  request row, checks the expected revision, permissions, self-approval rule, required documents and idempotency key.
* **Return** goes to any earlier enabled stage (default: previous). All approvals of the instance become
  `is_valid = false` (kept for history); documents unlock only for the stage the request returns to.
* **Execution**: purchase → requester/storekeeper records the PO; payment → accountant records the payment (maker),
  Đại Phát Director confirms (checker). Then the FPI Team post-review opens if the version enables it.

## Permissions

Three layers, all enforced in Postgres:

1. **Role permissions** (`role_permissions`), scoped by company/department through `user_roles`.
2. **Stage permissions** – who acts at a stage (`workflow_stages.assignee_role_id` + `assignment_company`
   request/parent/any) and which fields that party may edit (`workflow_field_permissions`). Sensitive financial fields
   can never be granted to approvers (trigger).
3. **Row Level Security** – deny by default; `authenticated` has `SELECT` only, through `app.can_view_request`.
   Every write is an RPC. Administrators have no request visibility and cannot approve.

## Documents

Upload: `prepare_document_upload` (permission + reserves version/path) → service role issues a one-time signed upload
URL → browser PUT with progress → server downloads the object, checks size, MIME magic bytes and SHA-256 →
`finalize_document_upload` activates the version. Submission locks all active versions (`is_locked`); locked versions
are immutable (trigger) – replacing creates a new version. Downloads: route handler reads the version with the user's
session and creates a 60-second signed URL with the user's session (storage policy re-checks).

## Notifications

`app.notify` writes an in-app notification and an `email_outbox` row (idempotency key per event+recipient) in the same
transaction as the business change. Delivery: `processEmailBatch` claims rows with `FOR UPDATE SKIP LOCKED`, renders a
template in the recipient's language, sends through the configured provider and records the result; failures retry with
exponential backoff and become `dead` after 5 attempts. It runs right after each action (`after()`), from the admin
page, and from Vercel Cron (`/api/cron/email`). Overdue reminders: `/api/cron/overdue`. Email links open the request
page, which requires sign-in; nothing is approved by following a link.

## PDF

`/api/requests/[id]/pdf?kind=form|comparison|history|package` renders with the user's permissions. Not fully approved
→ diagonal watermark, no QR. Fully approved → QR to `/verify/<token>` (token minted at final approval per revision).
The verify page shows only number, type, revision, status and approval time – no amounts or names.
