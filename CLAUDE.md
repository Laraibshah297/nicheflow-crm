# CLAUDE.md — NicheFlow CRM

Agent context and coding rules for this repository. Read this before changing anything.
Deep-dive docs live in `/docs` (PRD, architecture, schema, blueprints, API, deployment).

## 1. What this is

NicheFlow CRM is a **multi-tenant, config-driven CRM SaaS**. During onboarding a workspace picks a
**niche** (Dental, Medical, Garage, Software House, Fintech, Accounting, E-commerce, Real Estate,
Law, or Custom). A **Niche Blueprint** (a typed TypeScript config in `src/config/niches/`) is then
*materialised into the database* for that tenant: terminology dictionary, pipelines + stages,
custom field definitions, KPI definitions, and default automations. After seeding, the tenant owns
its copy and can edit it freely — the blueprint is a template, never a live reference.

The UI is generic. Everything niche-specific is resolved at runtime from the tenant's config:
`Entity` → "Patient" / "Vehicle" / "Merchant", `Deal` → "Treatment Plan" / "Job Card", etc.

## 2. Tech stack

| Concern            | Choice                                                          |
| ------------------ | --------------------------------------------------------------- |
| Framework          | Next.js 15 App Router, React 19, TypeScript `strict`            |
| Styling / UI       | Tailwind CSS v4, shadcn/ui (new-york), Lucide, Recharts         |
| DB / ORM           | PostgreSQL 16 + Prisma 6                                        |
| Auth               | Auth.js (NextAuth v5) — Credentials + Google, JWT sessions      |
| Validation / forms | Zod + React Hook Form; dynamic schemas built from field defs    |
| Client data        | Server Actions by default; TanStack Query for Kanban optimism   |
| Tests              | Vitest (unit/service), Playwright (e2e)                         |

Design tokens: dark-first, obsidian surface `#0A0A0B`, acid-lime primary `#A3E635`, full light
mode. Fonts: **Space Grotesk** (display/headings), **Inter** (body/UI).

## 3. Commands

```bash
npm run dev              # Next dev server (http://localhost:3000)
npm run build            # Production build (also type-checks)
npm run typecheck        # tsc --noEmit
npm run lint             # next lint
npm run test             # vitest run
npm run e2e              # playwright test (needs `npm run build` + seeded DB; port 3100)
npm run db:up            # docker compose up -d postgres
npm run db:migrate       # prisma migrate dev
npm run db:seed          # tsx prisma/seed.ts — one demo workspace per niche
npm run db:reset         # prisma migrate reset --force (drops + migrates + seeds)
npm run db:studio        # prisma studio
```

## 4. Folder structure & layering rules

```text
src/
├── app/                 # Routes only: (auth), onboarding, (dashboard)/[workspace]/..., api/
├── components/ui/       # shadcn primitives — no business logic, no data fetching
├── components/crm/      # Kanban, EntityDrawer, DynamicFieldRenderer, ActivityTimeline
├── components/dashboard/# KPI cards, charts — receive computed data via props
├── config/niches/       # One file per niche blueprint + registry (index.ts)
├── server/actions/      # "use server" entrypoints: parse input (Zod) → authorise → call service
├── server/services/     # Business logic. Pure TS, takes a TenantContext, no Next.js imports
├── server/repositories/ # The ONLY layer that imports Prisma. Every query scoped by tenantId
├── lib/                 # prisma client, rbac, dynamic zod builder, formatters, utils
└── types/               # Shared types (blueprint, custom fields, entities)
```

**Dependency direction is one-way:** `app/components → actions → services → repositories → prisma`.

- UI components and pages **never** import `@/lib/prisma` or anything in `server/repositories`.
- Services never import from `next/*` (keeps them unit-testable and reusable from jobs/webhooks).
- Server Actions are thin: `parse → requireRole → service → revalidatePath → return Result`.
- Blueprint files in `config/niches` are pure data — they import only types and `./_helpers`
  (`defineBlueprint`, `stages`, `terms`). Icons are lucide-react names (a test checks they exist).

## 5. Multi-tenancy security invariants (NON-NEGOTIABLE)

1. **Every tenant-owned table has a `tenantId` column** and a composite index starting with it.
2. **Every repository method takes `tenantId` as its first argument** and includes it in the
   `where` clause — including `update`/`delete` (use `updateMany`/`deleteMany` with
   `{ id, tenantId }` or a prior scoped `findFirst`). Never `findUnique({ where: { id } })` on a
   tenant-owned model.
3. `tenantId` is **never** read from client input. It comes from `requireTenant()` which resolves
   the active workspace from the session + URL slug and verifies membership.
4. Foreign keys across tenant tables (e.g. `Deal.entityId`) must be validated to belong to the
   same tenant before writes.
5. RBAC check happens in the action layer via `requireRole(ctx, "MANAGER")` using
   `ROLE_RANK` from `src/lib/rbac.ts`. Roles: `OWNER > ADMIN > MANAGER > STAFF`.
6. Webhook payloads and exports are built from tenant-scoped repository calls only.
7. Soft-deleted rows (`deletedAt != null`) are excluded by default in repositories.
8. Any new model: add `tenantId`, index, repository, and a line to `docs/03-DATABASE-SCHEMA.md`.

## 6. Niche Blueprint rules

- Blueprint type is `NicheBlueprint` in `src/types/blueprint.ts`. Adding a niche = add a file in
  `src/config/niches/`, register it in `index.ts`, add a section in `docs/04-NICHE-BLUEPRINTS.md`.
- Custom field `key`s are `snake_case`, stable forever (they are JSONB keys in `customData`).
  Never rename a key in a blueprint; add a new one and migrate.
- Field types: `text | textarea | number | currency | date | datetime | boolean | select |
  multiselect | email | phone | url`. `select`/`multiselect` require `options`.
- Terminology keys are fixed (`entity`, `deal`, `booking`, ...) each with `singular` and `plural`.
- Pipeline stage `key`s are stable; exactly one `isWon` and one `isLost` stage per pipeline
  (except intake/compliance pipelines that may omit them — see docs).

## 7. Naming conventions

- Files: `kebab-case.ts(x)`; React components `PascalCase`; hooks `useCamelCase`.
- Prisma models `PascalCase` singular; DB tables mapped to `snake_case` plural via `@@map`.
- Services: `XxxService` object of functions (`PipelineService.moveDeal`).
- Repositories: `xxxRepository` (`dealRepository.findMany(tenantId, filters)`).
- Server actions: verb-first, suffixed `Action` (`moveDealStageAction`).
- Webhook event names: `resource.past_tense_verb` (`lead.created`, `stage.changed`).
- Money is stored as `Decimal(14,2)` + ISO-4217 `currency` on the tenant; never floats.

## 8. Coding rules

- TypeScript strict; no `any` (use `unknown` + Zod). No non-null `!` on user data.
- Return `ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; fieldErrors? }`
  from server actions — do not throw across the network boundary.
- All dates stored UTC; formatted in the tenant's `timezone` at render.
- Write an `AuditLog` row for create/update/delete/stage-change on core records (service layer).
- Emit domain events through `WebhookService.emit(tenantId, event, payload)` — never call
  `fetch` to a customer URL inline in a request.
- Keep components server-first; add `"use client"` only where interactivity requires it.

## 9. Implementation status

- **Phase 1 (done):** Next.js 15 + Tailwind v4 + shadcn primitives, Prisma schema + `init`
  migration, 10 blueprints + validator, `BlueprintService.provision`, `TenantService.createWorkspace`,
  seed, Vitest (blueprints, custom fields, RBAC/terminology, DB provisioning).
- **Phase 2 (done):** Auth.js v5 (Credentials + optional Google, JWT), middleware, `requireUser` /
  `requireTenant` / `requireRole` / `requireCapability` in `src/server/auth/context.ts`, signup/login,
  3-step onboarding wizard → `createWorkspaceAction`, `/app` router (last-workspace cookie), workspace
  shell with `NicheProvider`/`useNiche()`, terminology sidebar, workspace switcher, interim overview.
- **Phase 3 (done):** `EntityService` + entity/activity/task/deal/audit/webhook repositories;
  entities list with URL-driven search, tag, owner and custom-field filters (`f.<key>`, `.gte`/`.lte`,
  whitelisted to `filterable` defs, see `src/lib/custom-filters.ts`); `DynamicFieldRenderer` (all 12
  types, grouped by section) with client+server validation from `buildCustomDataSchema`; detail
  drawer (`?open=<id>` / `?new=1`) with Details, Timeline, Tasks and Linked tabs; audit diffs and
  transactional webhook outbox (`WebhookService.emit(tx, …)` writes `WebhookDelivery` rows; the
  dispatcher lands in Phase 6). ESLint `no-restricted-imports` enforces the layering rules.
- **Phase 4 (done):** `DealService` (board, detail, create/update, `move`, `quickAdd`, remove) +
  `dealRepository` / `pipelineRepository`; fractional positions (`src/lib/fractional.ts`, column
  row-lock + re-spacing); stage moves write `STAGE_CHANGE` activity, audit, `stage.changed` and
  `deal.won`/`deal.lost`. `/w/[slug]/pipeline`: pipeline tabs, toolbar with DEAL filters, dnd-kit
  board (pointer + keyboard: Space/arrows/Space, Enter opens) with optimistic TanStack mutations,
  rollback toast, live column totals and weighted forecast, column quick-add, deal drawer (shared
  `record-panels.tsx`), record picker. `GET /api/w/[slug]/board` feeds refetches. Pure board state
  helpers in `components/crm/kanban/board-state.ts` are unit-tested. `ownerScope()` applies
  `staffSeesAllRecords=false` to boards, details and edits of both entities and deals.
- **Phase 5 (done):** `AnalyticsService` + `analyticsRepository`: KPI DSL validated by
  `kpiMetricSchema` and compiled to parameterised SQL (tenant + soft-delete scoped, JSONB custom
  fields, weighted value), periods resolved in the tenant timezone (`src/lib/kpi.ts`), per-card error
  isolation. Dashboard at `/w/[slug]`: KPI tiles, default-pipeline bar chart, 30-day trend, "My tasks"
  (complete inline), setup checklist (ADMIN+). Cached 60 s via `getCachedDashboard`, tag
  `kpiTag(tenantId)` revalidated by record/deal actions. Chart colours: `--viz-1`/`--viz-2` in
  `globals.css` (validated pair; every chart has a legend or labels plus a "View as table").
- **Phase 6 (done):** Settings at `/w/[slug]/settings/*` (ADMIN+; others see a denied panel):
  General, Pipelines (stable keys, one won/one lost, delete-with-move), Fields (type/target fixed,
  archive), Terminology, Members (link invites: hashed token + encrypted copy, `/invite/[token]`,
  last-owner protection), Webhooks, Automations. Onboarding has an optional 4th "Team" step.
  Webhooks: outbox dispatcher (`WebhookDispatcher`, SKIP LOCKED leases, retries 1m→12h, auto-disable
  at 20 failures), HMAC `v1=` signatures, AES-GCM secrets (`ENCRYPTION_KEY`), SSRF guard at save
  and connect (`WEBHOOK_ALLOW_PRIVATE_URLS` dev-only), test send, redeliver; `kickWebhookDispatcher()`
  (via `after()`) in any action that emits events. Automations run inside the emitting transaction;
  `date_field_due` runs from `/api/cron/daily` with `AutomationRun` idempotency. Cron routes need
  `Bearer CRON_SECRET`.
- **Phase 7 (done):** Bookings (`/w/[slug]/bookings`: week calendar + list, wall-clock times in the
  tenant zone via `src/lib/time.ts`, resource/assignee conflict checks under an advisory lock,
  `appointment.scheduled/updated/cancelled`). Tasks page (`/w/[slug]/tasks`: open/completed,
  assignee filter, quick add, drawer; all-day vs timed due dates, `src/lib/tasks.ts`) and `task.due`
  queued by `/api/cron/webhooks` (`dueNotifiedAt` once per due date). Quotes & invoices
  (`/w/[slug]/invoices`: line items, cents math in `src/lib/invoices.ts`, per-kind numbering, status
  transitions, PAID/VOID need `invoices.settle`, quote → invoice, print view at
  `/print/[slug]/invoices/[id]`, OVERDUE via `/api/cron/daily`, `invoice.paid`). REST API v1
  (`src/app/api/v1/**` → `apiRoute()` → `RestService`): keys in Settings → API (ADMIN+), acting as
  their creator; rate limit, `Idempotency-Key`, RFC 7807 errors — see `docs/05`.
- **Phase 8 (done):** CSV exports (`ExportService`, streamed from `/api/w/[slug]/export/[resource]`
  for entities, deals, bookings, tasks, invoices, quotes; `records.export` = MANAGER+, current
  filters honoured, BOM + formula-injection guard in `src/lib/csv.ts`, 50k row cap, `export` audit
  row). Global ⌘K palette (`components/workspace/command-palette.tsx`, `SearchService` →
  `/api/w/[slug]/search`, respects `ownerScope`). Deals list view (`/pipeline?view=list`, status
  chips, totals, cursor pages). Custom Niche Builder in onboarding (`src/lib/custom-builder.ts`
  draft → `buildBlueprint`, prunes broken KPIs/automations; JSON import/export; Settings → General
  "Export niche JSON" via `/api/w/[slug]/blueprint`). Sample data: `Entity.isDemo`, dashboard
  banner + Settings "Clear sample data" (ADMIN+). Owner controls: full JSON export
  (`/api/w/[slug]/data-export`, `workspace.export`), delete workspace (type slug; soft delete,
  keys revoked, webhooks disabled) purged after 30 days by `/api/cron/daily`. Dental/medical show
  a "not a certified EHR" notice (`CLINICAL_NICHES`).
- **Phase 9 (done):** Email outbox (`EmailMessage`, written in the causing transaction;
  `EmailDispatcher` with SKIP LOCKED leases, retries 1m→2h, 5xx = bounce) and transports
  (`src/server/email/transport.ts`: SMTP via `SMTP_URL`, else `log`); templates via `renderEmail()`
  (`src/lib/email.ts`, always escape). `kickDispatchers()` runs webhooks + email after the response.
  Invites are emailed. In-app notifications (`NotificationService.notify(tx, …)` → `Notification`
  + optional email; assignee/owner changes on tasks, deals, records, bookings, and `task.due`; never
  for your own action): bell in the shell, `/w/[slug]/notifications` with per-type email
  preferences (`Membership.notificationPrefs`). Invoices/quotes: "Email" (DRAFT → SENT, EMAIL
  activity) and "Copy link" → public `/share/invoices/[token]` (hashed token + encrypted copy,
  `viewedAt`). CSV import (`/w/[slug]/entities/import`, `records.import` = MANAGER+; client parses,
  server re-validates in ≤250-row chunks; dry run → skip/update/create duplicates → batch tag; no
  events fired). Shared Postgres rate limiter (`RateLimiter`, `rate_limit_buckets`) for the API,
  login lockout (10 per email / 15 min) and sign-up. `/api/cron/daily` housekeeping prunes old
  email, read notifications and buckets. Playwright suite in `e2e/` (`npm run e2e`) and GitHub
  Actions CI (`.github/workflows/ci.yml`).
- **Phase 10 (done):** Password reset (`/forgot-password` → mailed single-use 60-min token in
  `PasswordResetToken` → `/reset-password/[token]`; no account enumeration; `RESET_LIMIT`). Account
  mail is system mail (`EmailMessage.tenantId = null`). `User.sessionVersion` is stamped into the
  JWT (`sv`) and checked in the Node `jwt` callback (`src/auth.ts`); a reset bumps it, ending other
  sessions. Quote responses: the share page lets the client accept/decline (name + note) →
  `InvoiceService.respond` (rate-limited, refused after valid-until), status `DECLINED` added,
  `quote.accepted`/`quote.declined` (`response.source` client|staff), SYSTEM activity, actor-less
  audit (`AuditService.recordSystem`), owner notified (`quote.responded`). Public events use
  `EventActor` (`membershipId: null`). Trash (`/w/[slug]/trash`, MANAGER+): restore entities, deals,
  bookings (parent must be restored first; booking conflicts re-checked), "Delete forever" =
  `trash.purge` (ADMIN+). Billing was deliberately skipped (no payment provider yet).
- **Phase 11 (done):** Deal CSV import (`/w/[slug]/pipeline/import`, `records.import`): same
  `ImportWizard` (`kind="deal"`), pure mapping in `src/lib/deal-import.ts`, `DealImportService`
  (pipeline choice, stage by name/key, record by email → phone → unique name, optional creation of
  missing records with the batch tag, skip/update/create on same record + title, no events). Digest
  emails: `notificationPrefs.digest` (daily default / weekly Mondays / off), `src/lib/digest.ts`
  (period, windows, email), `DigestService.runDue` from `/api/cron/digests` (every 15 min, 07:00–12:00
  local, claimed via `Membership.digestSentKey`, empty ones not sent), "Email me one now".
  `updateNotificationPrefsAction` now merges partial updates.
- **Phase 12 (done):** Public booking page. Config in `Tenant.settings.bookingPage` (Settings →
  Booking page, ADMIN): services (resource and/or members), opening hours, notice, horizon, gap,
  auto-confirm. Pure slot engine `computeSlots` in `src/lib/booking-page.ts`. `/book/[slug]`
  (public, 404 while off) → `PublicBookingService.book` re-checks the slot under the booking lock,
  finds/creates the record, writes `Booking.source = "booking_page"` + hashed manage token, emits
  `appointment.scheduled`, notifies (`booking.requested`), emails the client a
  `/book/[slug]/manage/[token]` link to cancel (`reason: "client_cancelled"`). Honeypot + per-IP
  and per-email limits. "Booked online" badge in the drawer.
- **Phase 13 (done):** Client booking reminders. `Tenant.settings.bookingReminders` (Settings →
  Booking page, ADMIN: on/off, 1–168 h before, note). `BookingReminderService.runDue` from the
  every-minute webhooks cron claims due bookings (`Booking.reminderSentAt`, SKIP LOCKED), reuses or
  mints the manage link (`manageTokenEnc`), emails `booking.reminder` when the record has an email
  and always queues `appointment.reminder_due` (webhooks only; for WhatsApp/SMS via n8n). Moving a
  booking clears the stamp. Manage page: "I'll be there" (SCHEDULED → CONFIRMED,
  `appointment.updated` `source: "client"`) and "Add to calendar" (`calendar.ics`, `src/lib/ics.ts`).
- **Phase 14 (done):** Production hardening. Zod 4 (`error:` params, `z.record(key, value)`,
  `z.partialRecord` for enum keys). `next.config.ts`: `output: "standalone"`, CSP + HSTS and
  friends (`/book/<slug>` may be framed; token pages `no-referrer`/`no-store`). `src/instrumentation.ts`:
  `checkEnv` (`src/lib/env.ts`) exits a production server on bad config; `onRequestError` logs via
  `src/lib/log.ts` (JSON lines in production). `/api/health` (`HealthService`: DB ping, stale
  outbox = degraded). `not-found`, `error`, `global-error`, `robots`, `sitemap`, `icon.svg`.
  `clientIp` trusts only `TRUSTED_PROXY_HOPS` entries of `X-Forwarded-For`. `Dockerfile`
  (runner + migrate targets), `docker-compose.prod.yml` (postgres, migrate, app, cron loop),
  `.env.production.example`, `vercel.json` crons. Runbook in docs/06 §3.
- **Phase 15 (done):** Marketing site in `src/app/(marketing)` (dynamic, reads `siteConfig()` from
  env: `LEGAL_COMPANY_NAME`, `SUPPORT_EMAIL`…): landing with `VocabularyDemo`, `/pricing`,
  `/terms`, `/privacy` (`components/marketing/*`). Plans live in `src/config/plans.ts` (one source
  for pricing and limits). Root `generateMetadata` (metadataBase from `appBaseUrl()`), OG image.
  Keep the Privacy Policy in step with what the code does.
- **Phase 16 (done):** Account security at `/account` (`AccountService`, `accountRepository`, docs/02 §6j):
  name, password change (ends all sessions), email verification (`EmailVerificationToken`,
  `/verify-email/[token]`, shell banner; invites and invoice emails need it via `assertEmailVerified`),
  TOTP two-factor (`src/lib/totp.ts`, encrypted secret, replay-safe `totpLastStep`, hashed
  `RecoveryCode`s; `authorize` throws `2fa_required`/`2fa_invalid`, two-step `LoginForm`),
  sign out everywhere, delete account (blocked while sole owner).
- **Phase 17 (done):** Plans and limits with manual billing (docs/02 §6k). `Tenant.plan/planUntil/
  planTrial/planNote`; `effectivePlan` (`src/lib/plan.ts`: past `planUntil` = Free). New workspaces
  get a 14-day Pro trial. `PlanService.assertRoom` (tenant row lock, taken before the booking lock)
  on invite/accept, record create, imports (per row), bookings (staff + public page); features
  gate API keys/REST (403), webhook endpoints and `enqueueEvent`, and reminders (`plansWith`).
  Settings → Plan & usage; operator console `/admin` (`PLATFORM_ADMIN_EMAILS`, verified, 2FA in
  production, else 404) with audited `plan_change`; `plan.ending`/`plan.ended` emails from the daily
  cron. Tests that move the clock past 14 days must put their tenant on a plan without an end date.
- **Phase 18 (done):** Booking CSV import (`/w/[slug]/bookings/import`, docs/02 §6l):
  `ImportWizard kind="booking"`, `src/lib/booking-import.ts` (date/time/duration/status parsing,
  workspace time zone), `BookingImportService` (records as in the deal import, duplicate = same
  record + start, double-booking check for future active rows only, `source = "import"`; imported
  history doesn't use the monthly booking allowance). Record and deal imports now match name-only
  rows by name even when other rows have an email or phone.
- **Phase 19 (done):** Stripe and PayPal payments (docs/02 §6m). `Payment` model, hosted checkouts
  via `fetch` (`src/server/payments/gateways.ts`; tests override `gateways.make`). Plan payments from
  Settings → Plan & usage (OWNER, platform env keys, 1 or 12 months, no auto-renew, `extendPlanUntil`);
  invoice payments on the share page with the workspace's own keys (Settings → Payments,
  `settings.payments` = ADMIN, `Tenant.paymentConfig` encrypted). The provider is the source of
  truth: return URL, Stripe webhooks and the cron call `PaymentService.confirm`, applied once via
  `claimPaid`. `node:crypto` code stays in `src/server/payments/*` (never in `src/lib/payments.ts`).

UI note: wrap horizontally scrolling content in `relative overflow-x-auto` (absolute `sr-only`
text escapes a non-positioned scroller and widens the page on phones), and use `grid-cols-1`
on grids that contain such scrollers.

Auth notes: pages/layouts use `requireTenant` (404 for non-members); server actions use the
`*ForAction` variants and return `ActionResult` via `toActionError`. Zod schemas used by client
forms live in `src/lib/validation/*` (never import services into client components).
`next start` needs `AUTH_TRUST_HOST=true` or `AUTH_URL`. Middleware (edge) only checks that a
session cookie exists; never redirect signed-in users away from /login there — stale JWTs fail in
the page and would loop. Pages call `redirectIfSignedIn()` instead.

Config notes: Prisma reads `prisma.config.ts` (loads `.env` via dotenv; seed command lives there).
`tests/*.db.test.ts` need `DATABASE_URL` and are skipped without it.

Email/notification notes: never send mail inline — enqueue with `emailRepository.enqueue(tx, …)`
(or `NotificationService.notify(tx, …)`) inside the write's transaction, then `kickDispatchers()`
from the action. E2E specs use the `data-*` hooks in components (`data-bell`, `data-import-*`,
`data-send-panel`…); keep them when restyling.

## 10. Definition of done for a change

`npm run typecheck && npm run lint && npm run test` pass; migrations committed; seed still runs;
relevant `/docs` page updated.
