# Security

## Authentication
* Supabase Auth, email + password (minimum 10 characters). **Public sign-up is disabled**; users are invited by an
  administrator and set their password through the invitation link (`/auth/callback` → `/auth/set-password`).
* `proxy.ts` refreshes the session and redirects signed-out users to `/login?next=…` (only same-site relative `next`).
* Sign-in attempts are rate limited per email; disabled profiles cannot sign in or act.
* The demo login shortcuts only fill the normal form and are compiled out of production behaviour
  (`isDemoMode()` is false when `NODE_ENV=production`).

## Authorisation
* Deny by default: RLS on every table, `anon` has no table access, `authenticated` has `SELECT` only, filtered by
  `app.can_view_request` (requester, scoped `view_company`, `view_all`, or a participant of a task/post-review).
  Unsubmitted drafts are private to their requester.
* All writes go through `SECURITY DEFINER` RPCs with `search_path = ''`, which check permissions, company/department
  scope, current stage, expected revision and editable fields. No self-approval; administrators cannot approve or read
  requests and cannot grant themselves roles; administrative roles need `admin.roles_admin`.
* Approvers can never be granted sensitive financial fields (trigger on `workflow_field_permissions`).
* Concurrency: row locks, one pending task per instance, `lock_version`, idempotency keys on every decision.
* Pages for which a user lacks permission return 404 (no information leak about admin pages or other requests).

## Data protection
* Files live in a private bucket. Signed upload URLs are one-time; the server verifies size, magic bytes and SHA-256
  before activation. Downloads use 60-second signed URLs created with the user's own session; every download, PDF and
  CSV export is written to the audit log.
* The QR verification page reveals only number, type, revision, status and approval time.
* CSV exports neutralise spreadsheet formulas.
* Audit logs, approval actions, return actions and revisions are append-only, enforced by triggers and grants.

## Secrets
* `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `SMTP_PASSWORD`, `CRON_SECRET` are server-only environment
  variables (never `NEXT_PUBLIC_`), validated in `src/lib/env.ts`, imported only from `server-only` modules.
* `.env*.local` and `.env` are git-ignored; `.env.example` contains placeholders only.
* Cron endpoints require `Authorization: Bearer $CRON_SECRET` (constant-time compare); without the secret they are closed.

## Email
* Seed/demo recipients (`is_demo`, `@fpi-demo.test`) are suppressed whenever a real provider is configured.
* `EMAIL_PROVIDER=mock` is the default; nothing leaves the server until Resend or SMTP credentials are configured.
* Links in emails open the request page behind sign-in; no link performs an action.

## Headers
`X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, HSTS; `X-Powered-By` off.

## Not a digital signature
Online approvals are authenticated, time-stamped records in the audit trail. They are not certificate-based digital
signatures under the Law on Electronic Transactions; the UI and PDFs say so.
