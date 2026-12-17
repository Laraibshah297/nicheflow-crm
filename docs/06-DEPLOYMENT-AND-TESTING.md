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
| `TRUSTED_PROXY_HOPS` | prod | Proxies in front of the app that append to `X-Forwarded-For` (default `1`). The client IP for rate limits is that many entries from the right; `0` = no proxy, forwarding headers ignored |
| `LEGAL_COMPANY_NAME` / `SUPPORT_EMAIL` | prod | Shown in the footer, pricing, Terms and Privacy Policy (`src/config/site.ts`). Placeholders until set (start-up warning) |
| `LEGAL_ADDRESS` / `LEGAL_JURISDICTION` / `LEGAL_UPDATED` | optional | Postal address, governing law and "last updated" date on the legal pages |
| `PLATFORM_ADMIN_EMAILS` | prod | Comma-separated emails that may open the operator console `/admin` and set workspace plans (manual billing). The accounts must have a verified email and, in production, two-factor on. Empty = nobody (start-up warning) |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | optional | Platform Stripe account for **plan** payments (Settings → Plan & usage). Webhook endpoint: `https://<app>/api/payments/stripe/webhook`, event `checkout.session.completed`. Workspaces' invoice payments use their own keys (Settings → Payments) |
| `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` / `PAYPAL_MODE` | optional | Platform PayPal REST app for plan payments; `PAYPAL_MODE` = `sandbox` (default) or `live` |
| `LOG_LEVEL` | optional | `debug` / `info` (production default) / `warn` / `error`. Production logs are one JSON object per line |
| `APP_VERSION` | optional | Shown by `/api/health`; the Dockerfile takes it as a build arg |
| `SKIP_ENV_CHECK` | emergency | `1` lets a production server start despite configuration errors. Don't leave it on |

**Start-up check.** `src/instrumentation.ts` runs `checkEnv` (`src/lib/env.ts`) when a server starts.
In production, missing or placeholder `DATABASE_URL`, `AUTH_SECRET` (≥ 32 chars), `ENCRYPTION_KEY`
(32 bytes), `CRON_SECRET`, a public URL, or `EMAIL_TRANSPORT=smtp` without `SMTP_URL` **stop the
process with exit code 1** and one log line per problem (names only, never values). Weak settings
(no SMTP, short cron secret, private webhooks allowed, non-https URL) are logged as warnings.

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

The build uses `output: "standalone"`: `.next/standalone/server.js` plus `.next/static` and
`public/` is the whole app (no `node_modules` install on the server). Migrations run **before**
the new version takes traffic and are additive (expand/contract), so the old version keeps
working while they run.

**Option A: Docker on one server (VPS, Hetzner, DigitalOcean, Lightsail)**
1. `cp .env.production.example .env.production` and fill in every value (each secret generated
   separately). Keep an offline copy of `ENCRYPTION_KEY`: without it, webhook secrets and
   share/manage links stored encrypted cannot be read.
2. `docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build`. This starts
   Postgres, runs `migrate` (the Dockerfile's `migrate` target, `prisma migrate deploy`) once, then
   `app` (non-root, `HEALTHCHECK` on `/api/health`) and `cron`, a curl loop calling
   `/api/cron/webhooks` every minute, `/digests` every 15 min and `/daily` once a day.
3. Put a TLS proxy in front of port 3000 (Caddy: `app.yourdomain.com { reverse_proxy localhost:3000 }`
   gets certificates automatically). Keep `TRUSTED_PROXY_HOPS=1` and do not publish port 3000 to
   the internet (`APP_PORT=127.0.0.1:3000`).
4. Upgrades: `git pull && docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build`.
   Docker Hub rate-limited? Build with `--build-arg NODE_IMAGE=mirror.gcr.io/library/node:22-bookworm-slim`.

**Option B: Vercel + managed Postgres (Neon, Supabase, RDS)**
1. Set the environment variables from §1 in the project. Use the provider's pooled URL for
   `DATABASE_URL` (Neon: `-pooler` host; Supabase: port 6543 with `?pgbouncer=true&connection_limit=1`).
2. Build: Vercel runs the `vercel-build` script, which applies migrations on production builds
   only, using `DATABASE_URL_UNPOOLED` when set (the Neon integration sets it), then `next build`.
3. `vercel.json` declares only the daily cron (`17 3 * * *` → `/api/cron/daily`), which every
   Vercel plan allows. `/api/cron/webhooks` (every minute) and `/api/cron/digests` (every 15 min)
   are called by `.github/workflows/cron.yml` every 5 minutes once the repository secrets
   `APP_URL` and `CRON_SECRET` are set (GitHub may delay scheduled runs). On a paid Vercel plan
   you can add them back to `vercel.json` instead.
   Vercel sends `Authorization: Bearer $CRON_SECRET` to its own cron itself when `CRON_SECRET` is set. `TRUSTED_PROXY_HOPS=1` is right for Vercel.

**What the crons do.** `/api/cron/webhooks` queues `task.due` and client booking reminders,
then dispatches webhooks and email; `task.due` only fires on time if it really runs every
minute. `/api/cron/daily`: overdue invoices, date-field automations, idempotency-key purge,
30-day hard delete of soft-deleted workspaces and records, email / notification / rate-limit
housekeeping, plan end reminders to owners (safe to run more than once a day: `AutomationRun`
idempotency, `planNoticeKey`). `/api/cron/digests`:
daily/weekly digests between 07:00 and 12:00 workspace time, once per member per period.

**Health.** `GET /api/health` → `200 {"status":"ok"}`; `"degraded"` when email or webhooks have
waited more than 10 minutes past their time (the cron is not running); `503 "down"` when the
database is unreachable. With `Authorization: Bearer $CRON_SECRET` it also returns the queue sizes.
Point the load balancer and an uptime monitor (UptimeRobot, Better Stack) at it and alert on
anything but `ok`.

**Security headers** (`next.config.ts`): CSP with no third-party origins (`frame-ancestors 'none'`,
`object-src 'none'`, `form-action 'self' https://accounts.google.com`), HSTS (2 years), `nosniff`,
`Referrer-Policy`, `Permissions-Policy`, no `X-Powered-By`. `/book/<slug>` may be framed, so a
business can embed its booking page with
`<iframe src="https://app.yourdomain.com/book/<slug>" style="width:100%;height:900px;border:0"></iframe>`.
Token links (`/book/*/manage`, `/share`, `/invite`, `/reset-password`) send no referrer and are
`no-store`. `robots.txt` keeps the app, APIs and token links out of search engines.

**Rate limits** (API 600/min per key; login 10 failures per email and 100 per IP per 15 min;
sign-up 10 per IP per hour; booking page per IP and per email) are counted in Postgres
(`rate_limit_buckets`), so they hold across instances. Make sure clients cannot reach the app
around the proxy, and set `TRUSTED_PROXY_HOPS` to the number of proxies.

**Email:** set `SMTP_URL` and `EMAIL_FROM`, and verify the sending domain with the provider
(SPF, DKIM, and a DMARC record such as `v=DMARC1; p=none; rua=mailto:you@yourdomain.com`).
Mail leaves through the outbox (`email_messages`), so a provider outage delays mail instead of
failing requests; Settings → General lists recent messages and their status.

**Logs and errors.** Production logs are JSON lines; every unhandled server error is logged once
by `onRequestError` (path without query string, route, error, digest). The error page shows the
digest as a "Reference" so a customer's report can be matched to the log line. Ship stdout to
any log service (Better Stack, Axiom, Datadog, CloudWatch).

**Backups:** daily `pg_dump` (or the provider's snapshots) plus point-in-time recovery for 7–30
days, copied off the server. Test a restore before launch:
`pg_dump -Fc "$DATABASE_URL" > nicheflow.dump` and `pg_restore -d "$RESTORE_URL" --no-owner nicheflow.dump`.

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
- [ ] Terms and Privacy Policy reviewed by a lawyer for your jurisdiction; `LEGAL_*` and `SUPPORT_EMAIL` set; the policy still matches what the app does (cookies, retention, providers)
- [ ] Account security: sign up → confirmation email arrives → banner disappears; turn on 2FA with a real authenticator app → sign out → sign in asks for the code; a recovery code works once
- [ ] Booking import: export appointments from your old system → import with the right date format → spot-check times in the week view (workspace time zone); re-import skips everything
- [ ] Plans: sign up a test workspace → Settings → Plan & usage shows the 14-day Pro trial; as the operator (`PLATFORM_ADMIN_EMAILS`, 2FA on) set it to Free at `/admin` → webhooks/API/reminder notices appear and a third member invite is refused; set Pro with a paid-until date → they work again
- [ ] Payments: with test keys, pay a Pro month from Settings → Plan & usage (Stripe test card 4242…) → plan end date moves; connect test keys in a workspace's Settings → Payments, pay a shared invoice → it turns Paid and the owner is notified
- [ ] Production config: the server starts with no `config:` errors; warnings understood
- [ ] `/api/health` is `ok` from outside; the uptime monitor alerts when the app is stopped
- [ ] `curl -I https://app/login` shows the CSP and HSTS headers; `/robots.txt` and `/sitemap.xml` use the real domain
- [ ] A restore from last night's backup works on a scratch database
- [ ] `npm audit --omit=dev` reports no vulnerabilities
- [ ] Docs in `/docs` updated for any schema/API/blueprint change

## 6. Billing

**Online (Phase 19).** Set the Stripe and/or PayPal platform variables above. In the Stripe
dashboard add a webhook to `https://<app>/api/payments/stripe/webhook` for
`checkout.session.completed` and put its signing secret in `STRIPE_WEBHOOK_SECRET`. Owners then pay
for 1 or 12 months in Settings → Plan & usage; the plan is extended at once (no auto-renew; the
`plan.ending` email reminds them). Payments that never come back are re-checked by the
every-minute cron for 48 h. A workspace that wants its clients to pay invoices online connects its
own keys in Settings → Payments (and, for Stripe, may add the per-workspace webhook URL shown there).

**Manual** (bank transfer, or no provider configured):

1. A customer clicks **Upgrade** in Settings → Plan & usage; you get an email naming the workspace slug.
2. Send an invoice (your accounting tool) with bank-transfer details.
3. When the money arrives, open `/admin`, search the slug, set **Pro** or **Business**, a paid-until
   date (use "+1 month" / "+1 year") and the invoice number as the note. Save. It takes effect at once.
4. Three days before the date the owners get a reminder email; after it the workspace works as Free
   (nothing is deleted) until you renew it the same way.
