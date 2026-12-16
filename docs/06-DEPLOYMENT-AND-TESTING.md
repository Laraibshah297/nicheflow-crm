# 06 — Deployment & Testing

## 1. Environment variables

| Variable | Required | Example / notes |
| --- | --- | --- |
| `DATABASE_URL` | ✓ | `postgresql://nicheflow:nicheflow@localhost:5432/nicheflow?schema=public` |
| `AUTH_SECRET` | ✓ | `openssl rand -base64 32` |
| `AUTH_URL` | prod | `https://app.nicheflow.io` — or set `AUTH_TRUST_HOST=true` behind a trusted proxy / for local `next start` (Auth.js rejects untrusted hosts in production mode) |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | optional | Google provider is enabled only when both are set |
| `ENCRYPTION_KEY` | ✓ | 32-byte base64 — encrypts webhook secrets (`openssl rand -base64 32`) |
| `CRON_SECRET` | prod | Bearer token required by `/api/cron/*` (`openssl rand -hex 32`); the routes refuse every call while it is unset or `replace-me` |
| `WEBHOOK_ALLOW_PRIVATE_URLS` | dev only | `true` allows `http://` and private/loopback webhook URLs (local n8n, e2e receivers). **Never set in production** — it disables the SSRF guard |
| `NEXT_PUBLIC_APP_URL` | ✓ | `http://localhost:3000` |
| `SEED_DEMO_PASSWORD` | optional | Password for seeded demo users (default `demo12345`) |
| `SMTP_URL` | prod | `smtps://user:pass@smtp.example.com:465` — any SMTP provider (Postmark, SES, Resend, Mailgun…). Without it mail is only logged |
| `EMAIL_FROM` | prod | `NicheFlow <no-reply@yourdomain.com>` — the domain must be verified (SPF/DKIM) with the provider. Shown as `"<Workspace> via NicheFlow"` |
| `EMAIL_TRANSPORT` | optional | `smtp` or `log`; defaults to `smtp` when `SMTP_URL` is set, else `log` (prints mail to the server log and marks it sent) |
| `RATE_LIMIT_STORE` | optional | `memory` keeps rate-limit counters in process (single instance / tests); default is Postgres, shared by all instances |

`.env.example` in the repo mirrors this table. Never commit `.env`.

## 2. Local setup

```bash
cp .env.example .env
npm install
npm run db:up          # starts postgres:16 via docker compose (or use a local Postgres)
npm run db:migrate     # applies migrations, generates Prisma client
npm run db:seed        # one demo workspace per niche
npm run dev
```

`docker-compose.yml` runs `postgres:16-alpine` on 5432 with a named volume.

### Seeded demo workspaces

`prisma/seed.ts` wipes and recreates demo data. Each niche gets a workspace provisioned through
the **same `BlueprintService.provision()` used by onboarding**, so the seed doubles as an
integration test of provisioning.

| Login (password `demo12345`) | Workspace slug | Niche |
| --- | --- | --- |
| `owner@nicheflow.dev` | all 10 below (Owner) | — |
| `dental@nicheflow.dev` | `smile-dental` | Dental |
| `medical@nicheflow.dev` | `citycare-clinic` | Medical |
| `garage@nicheflow.dev` | `torque-garage` | Garage |
| `software@nicheflow.dev` | `pixelforge-studio` | Software house |
| `fintech@nicheflow.dev` | `payloop-fintech` | Fintech |
| `accounting@nicheflow.dev` | `ledgerline-tax` | Accounting |
| `ecommerce@nicheflow.dev` | `urbanthread-store` | E-commerce |
| `realestate@nicheflow.dev` | `keystone-realty` | Real estate |
| `law@nicheflow.dev` | `veritas-law` | Law |
| `custom@nicheflow.dev` | `acme-custom` | Custom |

Niche users are `ADMIN` of their workspace; `owner@` is `OWNER` of all (for the switcher demo).
A `staff@nicheflow.dev` user is `STAFF` in `smile-dental` and `torque-garage` for RBAC testing.

## 3. Production deployment

**Option A — Vercel + managed Postgres (Neon / Supabase / RDS)**
1. Set env vars; `DATABASE_URL` with pooling (`?pgbouncer=true&connection_limit=1`) and
   `DIRECT_URL` for migrations.
2. Build command: `prisma migrate deploy && next build`.
3. Vercel Cron: `* * * * *` → `/api/cron/webhooks` (queues `task.due` and client booking reminders, then dispatches webhooks
   and email), `0 3 * * *` → `/api/cron/daily` (overdue invoices, date-field automations,
   idempotency-key purge, 30-day hard delete of soft-deleted workspaces and records, email /
   notification / rate-limit housekeeping). The `task.due` sweep only fires within the
   1-minute window if the webhooks cron really runs every minute. Vercel sends
   `Authorization: Bearer $CRON_SECRET` automatically when `CRON_SECRET` is set. Any other
   scheduler: `curl -H "Authorization: Bearer $CRON_SECRET" https://app/api/cron/webhooks`.
   Running the daily route more than once a day is safe (`AutomationRun` idempotency).
   `*/15 * * * *` → `/api/cron/digests` (daily/weekly digest emails, sent between 07:00 and
   12:00 workspace time; each period goes once per member, so extra runs are harmless).

**Option B — Docker (any VPS / ECS / Fly)**
Multi-stage `Dockerfile` with `output: "standalone"`; run `prisma migrate deploy` as a release
step; run the webhook dispatcher as a second process (`node dist/worker.js`) instead of cron.

**Rate limits** (API 600/min per key; login 10 failures per email and 100 per IP per 15 min;
sign-up 10 per IP per hour) are counted in Postgres (`rate_limit_buckets`), so they hold across
instances. The client IP comes from the first `X-Forwarded-For` hop — make sure your proxy or
platform sets it (Vercel does) and that clients cannot reach the app around the proxy.

**Email:** set `SMTP_URL` and `EMAIL_FROM`. Mail leaves through the outbox (`email_messages`),
so a provider outage delays mail instead of failing requests; Settings → General lists recent
messages and their status. Without `SMTP_URL` the app logs mail instead of sending it, and says
so in Settings.

**Backups:** daily snapshots + PITR (7–30 days). **Monitoring:** Sentry, uptime check on
`/api/health` (DB ping), alert on `webhook_deliveries` FAILED rate.

## 4. Testing strategy

| Layer | Tool | What |
| --- | --- | --- |
| Blueprint configs | Vitest | Every blueprint passes `nicheBlueprintSchema`; unique keys; select options; won/lost stages; KPI refs valid |
| Lib | Vitest | `buildCustomDataSchema` per field type; `t()` terminology; RBAC `hasRole`; HMAC sign/verify; fractional positions |
| Services | Vitest + test DB | Provisioning idempotency; moveDeal won/lost side-effects; outbox rows created in tx; KPI DSL compile |
| Tenant isolation | Vitest + test DB | Two tenants; every repository method called with tenant A's id never returns/mutates tenant B rows |
| REST API | Vitest + test DB | Key auth (revoked/other tenant), idempotent replay and mismatch, partial PATCH, staff visibility through keys |
| Email / notifications / import | Vitest + test DB | Outbox retries and bounces, notification opt-outs, invite mail, invoice send + share link, import dry run / update mode, rate limiter (`tests/phase9.db.test.ts`) |
| Reset / quotes / Trash | Vitest + test DB | Reset token single use + expiry + rate limit, session version bump, system mail; client accept/decline (expired, invoices refused, automation task to the owner, notification, actor-less audit); Trash list, restore order, booking conflict on restore, purge (`tests/phase10.db.test.ts`) |
| Deal import / digests | Vitest (+ test DB) | Mapping guesses and row parsing, stage matching, digest periods/windows/email (`src/lib/__tests__/phase11.test.ts`); import links by email, creates and reuses new records, in-file and existing duplicates, update moves stage, name ambiguity; digests once per period, 07:00–12:00 window, weekly on Mondays, empty ones claimed not sent, "email me one now" limit (`tests/phase11.db.test.ts`) |
| Public booking page | Vitest (+ test DB) | Config schema and defaults, slot engine (hours, notice, horizon, resource/member/buffer conflicts, least-busy member, DST), client input (`src/lib/__tests__/phase12.test.ts`); 404 while off, save validation, booking writes record/booking/activity/audit/notification/email, taken slot refused, record reuse, auto-confirm, simultaneous bookings (one wins), honeypot and rate limits, manage + cancel once, no cancel after start (`tests/phase12.db.test.ts`) |
| Booking reminders | Vitest (+ test DB) | Config, lead-time wording, .ics escaping/folding, reminder email (`src/lib/__tests__/phase13.test.ts`); which bookings are due (window, fresh, online inside window, cancelled, past, reminders off, staff-made inside window), once only, webhook without email, manage link reused, client confirm (idempotent) + calendar status, moving clears the reminder (`tests/phase13.db.test.ts`) |
| E2E | Playwright (`e2e/`) | Cron sends a reminder → client confirms from it and downloads the .ics → staff see "Reminder sent"; admin changes the lead time; client books on the public page → staff notified + "Booked online" → client cancels from the emailed link; admin edits the page and turning it off 404s it; Deal CSV import into a chosen pipeline, digest preference + "Email me one now", Forgot → reset password (other session signed out), client accepts a quote from its share link, delete → Trash → restore, staff denied Trash, login, signup → onboarding, records + ⌘K + CSV export, CSV import, invoice email + public share link, assignment → bell, staff permissions, phone layout (no horizontal overflow) |

**Running the e2e suite** (needs the seeded database and a production build):

```bash
npm run build
npm run e2e            # starts `next start -p 3100` itself, or reuses one already running there
```

`E2E_BASE_URL` points the suite at a running deployment instead. Locally Playwright uses the
installed Chromium; in CI the workflow runs `npx playwright install --with-deps chromium`. The
specs create uniquely named data, so they can run again on the same database.

**CI** (`.github/workflows/ci.yml`, on pushes to `main` and on pull requests): a `postgres:16`
service, `npm ci`, `prisma migrate deploy`, seed, typecheck, lint, Vitest (DB tests included),
`next build`, then the Playwright suite; the HTML report is uploaded when it fails. The workflow
sets throwaway secrets for its own database; mail uses the `log` transport.

Test DB: `DATABASE_URL` pointing to `nicheflow_test`; `prisma migrate reset --force --skip-seed`
before the suite.

## 5. Release checklist

- [ ] `npm run typecheck`, `npm run lint`, `npm run test` green
- [ ] `prisma migrate diff` reviewed; no destructive change without expand/contract plan
- [ ] Seed runs cleanly from scratch (`npm run db:reset`)
- [ ] Onboarding smoke test for at least Dental, Garage, Software, Custom
- [ ] Kanban: drag between stages, drag rejected (simulate 500) rolls back
- [ ] Staff cannot reach Settings → Pipelines/Fields/Webhooks (403 + hidden nav)
- [ ] Cross-tenant: changing slug in URL to a workspace you're not a member of → 404
- [ ] REST: `GET /api/v1/me` with a fresh key; replayed POST returns `Idempotent-Replayed`
- [ ] Webhook test payload received in n8n; signature verifies; redeliver works
- [ ] CSV export opens in Excel/Sheets with accents intact; staff get 403
- [ ] ⌘K search finds a record, deal and invoice number; Enter opens the drawer
- [ ] Custom niche: build → workspace created → "Export niche JSON" re-imports cleanly
- [ ] Delete workspace (throwaway) → members get 404; data export downloads first
- [ ] `npm run e2e` green against the build
- [ ] Email: send an invite and an invoice through the real SMTP provider; they arrive (not in spam), replies go to the sender, the share link opens signed out
- [ ] CSV import: a 1 000-row file with duplicates → review counts make sense → import → tag filter shows them
- [ ] Password reset: the email arrives, the link works once, other devices are signed out
- [ ] Quote: client accepts from the share link → owner gets a notification; an expired quote can't be accepted
- [ ] Trash: delete a record with deals → restore it → deals come back; staff don't see Trash
- [ ] Deal import: a CSV from another CRM into a non-default pipeline → stages and records match; re-import skips everything
- [ ] Digests: the `/api/cron/digests` schedule runs; a member gets one at ~07:00 their workspace time and none on an empty day
- [ ] Booking page: book from a phone on mobile data → confirmation email arrives with a working cancel link; the slot disappears; staff get the notification
- [ ] Reminders: turn them on, create a booking for tomorrow for a record with your email → the reminder arrives ~24 h before; "I'll be there" confirms it; the .ics opens in Google/Apple Calendar at the right local time
- [ ] Light and dark mode visually checked on dashboard, board, drawer
- [ ] Docs in `/docs` updated for any schema/API/blueprint change
