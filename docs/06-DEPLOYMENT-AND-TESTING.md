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
3. Vercel Cron: `* * * * *` → `/api/cron/webhooks` (queues `task.due`, then dispatches),
   `0 3 * * *` → `/api/cron/daily` (overdue invoices, date-field automations, idempotency-key
   purge, 30-day hard delete of soft-deleted workspaces and records). The `task.due` sweep only fires within the
   1-minute window if the webhooks cron really runs every minute. Vercel sends
   `Authorization: Bearer $CRON_SECRET` automatically when `CRON_SECRET` is set. Any other
   scheduler: `curl -H "Authorization: Bearer $CRON_SECRET" https://app/api/cron/webhooks`.
   Running the daily route more than once a day is safe (`AutomationRun` idempotency).

**Option B — Docker (any VPS / ECS / Fly)**
Multi-stage `Dockerfile` with `output: "standalone"`; run `prisma migrate deploy` as a release
step; run the webhook dispatcher as a second process (`node dist/worker.js`) instead of cron.

**API rate limit:** 600 requests/min per key, counted in memory **per instance**. With several
instances (Vercel functions scale out) the effective limit is higher; back `rateLimit()` in
`src/server/api/http.ts` with Redis/Upstash before relying on it.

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
| E2E | Playwright | Signup → onboarding (each niche) → board drag → drawer edit → add custom field → webhook test |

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
- [ ] Light and dark mode visually checked on dashboard, board, drawer
- [ ] Docs in `/docs` updated for any schema/API/blueprint change
