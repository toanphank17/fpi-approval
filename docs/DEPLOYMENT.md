# Deployment

Target: **Supabase** (managed Postgres/Auth/Storage, region Singapore `ap-southeast-1`) + **Vercel** (Next.js, cron).
Nothing in this document has been executed yet – each step needs the owner's approval and accounts.

## 1. Supabase
1. Create a project (Pro plan recommended for daily backups + PITR option). Note the URL, anon key and service-role key.
2. Link and push the schema: `npx supabase link --project-ref <ref>` then `npx supabase db push`.
   Do **not** run `seed.sql` in production. For a demo/staging project only: `psql "$DB_URL" -f supabase/seed.sql`
   then `ALLOW_DEMO_SEED=true npm run seed:storage`.
3. Auth settings: disable sign-ups; minimum password length 10; Site URL = the Vercel domain; redirect URL
   `https://<domain>/auth/callback`; configure custom SMTP for Auth emails (invitations, password reset) – the built-in
   Supabase mailer is rate limited and only for testing.
4. Edit the invitation and recovery email templates to use
   `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=invite` (and `type=recovery`).
5. Create the first administrator: invite the person in Supabase Auth, then run `scripts/bootstrap-admin.sql`
   (edit the e-mail first) in the SQL editor. Everything else is done in the app under *Admin*.

## 2. Vercel
1. Import the Git repository, framework Next.js, Node 20+.
2. Environment variables (Production and Preview):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_BASE_URL`,
   `EMAIL_PROVIDER`, `EMAIL_FROM`, `RESEND_API_KEY` or `SMTP_*`, `CRON_SECRET` (≥ 16 random chars). Leave
   `DEMO_MODE` unset in production.
3. `vercel.json` schedules `/api/cron/email` daily at 00:00 UTC (Hobby-plan limit; set `*/5 * * * *` on Pro) and `/api/cron/overdue` daily at 01:00 UTC (08:00 VN).
   On the Hobby plan crons run at most once a day – emails are still sent immediately after each action; the cron is a
   retry safety net. Pro allows the 5-minute schedule.
4. Region: `sin1` (Singapore) to sit next to the database.

## 3. Email
* **Resend**: verify the sending domain (SPF, DKIM), set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM`.
* **SMTP** (e.g. Microsoft 365 / Google Workspace): `EMAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
  `SMTP_PASSWORD`, `SMTP_SECURE`.
* Check *Admin → Settings → Email outbox* after the first approvals; demo recipients show as `suppressed`.

## 4. Backups and recovery
* Supabase daily backups (7 days on Pro); enable **Point-in-Time Recovery** for approval data if the budget allows.
* Weekly logical export kept outside Supabase: `pg_dump --format=custom` of schema `public` via a scheduled job, stored
  encrypted (e.g. company OneDrive/S3) for 12 months.
* Storage bucket `request-documents`: periodic copy with `supabase storage cp -r` or the S3-compatible API.
* Restore drill twice a year: restore to a new project, point a preview deployment at it, verify a sample of PDFs and
  attachments (SHA-256 recorded in `document_versions`).

## 5. Release checklist
`npm run typecheck && npm run lint && npm test && npm run build`; integration + E2E against a fresh local stack
(`npm run db:reset && npm run test:integration && npm run db:reset && npm run e2e`); `supabase db push --dry-run`
before pushing migrations.
