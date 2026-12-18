# Implementation plan and status

| Phase | Scope | Status |
|---|---|---|
| 1. Foundation | Next.js, Supabase, schema, RLS, auth (invite only), i18n VI/EN, app shell, design tokens | ✅ done |
| 2. Workflow core | routing S/A/B, versions, tasks, approve/return/reject, invalidation, resubmission, numbering, revisions, audit | ✅ done |
| 3. Requests UI | list/filters/saved filters, ĐNMH & ĐNTT editors with autosave, quotation comparison & confirmation, documents (versioned, locked), detail page, timeline, comments, inbox, dashboard | ✅ done |
| 4. Finance & control | PO recording, payment records (maker–checker), post-review, flags, PO/payment/post-review lists, document centre | ✅ done |
| 5. Output & notifications | email outbox + mock/Resend/SMTP, overdue cron, bilingual PDFs (form, comparison, history, package) with watermark and QR, public verification, CSV export | ✅ done |
| 6. Administration & hardening | organisation, users/roles/invitations, workflow versions, rules, settings, audit viewer; 28 DB/unit tests, 8 E2E tests; docs | ✅ done |
| Go-live | create Supabase + Vercel + email accounts, real users, pilot with Đại Phát, training | ⏳ waiting for approval |

## Next candidates (not in MVP)
* Merge the uploaded attachment PDFs into the "package" PDF (currently an indexed list with SHA-256).
* Delegation / out-of-office substitutes.
* Excel (xlsx) export in the original DNMH/DNTT layout.
* Budget control per department/cost centre.
* Microsoft Teams/Zalo notifications.
