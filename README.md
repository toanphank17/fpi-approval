# FPI Approval System

Web application for online approval of **purchase requests (ĐNMH)** and **payment requests (ĐNTT)** at FPI and its
subsidiary factory Đại Phát. It replaces paper forms, wet signatures and e-mail "OK/NG" replies with a configurable,
auditable workflow. Approved forms can be printed as bilingual A4 PDFs carrying a QR verification code.

> Online approvals are recorded in the system. They are **not** certificate-based digital signatures.

## Stack

| Layer | Choice |
|---|---|
| Web | Next.js 16 (App Router, Server Actions, `proxy.ts`), React 19, TypeScript strict |
| UI | Tailwind CSS v4, shadcn-style components on Radix, Lucide icons, Recharts, Sonner |
| i18n | next-intl (Vietnamese default, English), cookie based – no locale in URLs |
| Data | Supabase: Postgres (workflow engine in SQL), Auth, Storage (private bucket), Row Level Security |
| Validation | Zod on every server action; the database re-validates everything |
| Email | Transactional outbox in Postgres → mock / Resend / SMTP (nodemailer) |
| PDF | @react-pdf/renderer with embedded Inter (Vietnamese glyphs), `qrcode` |
| Tests | Vitest (unit + database integration against local Supabase), Playwright E2E |
| Hosting | Vercel (app + cron) + Supabase (managed) |

## Quick start (local)

Requirements: Node 20+, Docker, the Supabase CLI (`npx supabase`).

```bash
npm install
cp .env.example .env.local          # then paste the keys printed by the next command
npm run db:start                    # local Supabase (Postgres, Auth, Storage, Mailpit)
npm run db:reset                    # migrations + demo seed + demo attachments
npm run dev                         # http://localhost:3000
```

Demo accounts (local/demo only, password `Demo@123456`, all on the reserved `@fpi-demo.test` domain):
`requester`, `pm`, `deputy`, `accountant`, `fm`, `dpdirector`, `fpiteam`, `fpidirector`, `storekeeper`, `qc`, `viewer`,
`auditor`, `admin`, `superadmin` – e.g. `fm@fpi-demo.test`. With `DEMO_MODE=true` (ignored in production builds)
the login page shows one-click shortcuts that simply fill the normal sign-in form.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck`, `npm run lint` | TypeScript and ESLint |
| `npm test` | Unit tests (money, VND words, routing preview) |
| `npm run test:integration` | 21 database tests (routing, RLS, concurrency, invalidation, audit…) – run `npm run db:reset` first |
| `npm run e2e` | Playwright (login redirect, email link, approval, PDF watermark/QR, autosave, mobile) – reset first |
| `npm run db:reset` | Recreate the local database with demo data |

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) – modules, request lifecycle, workflow engine, files, email, PDF
- [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md) – routing, quotation rule, return/resubmission, **conflicts and assumptions**
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) – tables, invariants, functions
- [docs/SECURITY.md](docs/SECURITY.md) – auth, RLS, secrets, threat model
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) – Supabase + Vercel + email set-up, backups
- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) – phases and status
- `docs/reference/` – SOP-PUR-01, SOP-PAY-01 and the ĐNMH/ĐNTT Excel forms the rules were derived from
