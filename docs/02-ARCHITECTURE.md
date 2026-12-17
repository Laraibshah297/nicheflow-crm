# 02 — System Architecture

## 1. Style: modular monolith, clean layering

NicheFlow ships as one Next.js deployable backed by one PostgreSQL database. Inside, code is
organised as **modules** (tenancy, blueprint, entities, pipeline, bookings, activities,
billing-docs, analytics, webhooks) that each follow the same four layers:

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Presentation   app/ routes, components/ (RSC + client islands)        │
│        │  calls                                                       │
│  Application    server/actions/*  — Zod parse, auth, RBAC, revalidate │
│        │  calls                                                       │
│  Domain         server/services/* — business rules, events, audit     │
│        │  calls                                                       │
│  Infrastructure server/repositories/* — Prisma, tenant scoping        │
└──────────────────────────────────────────────────────────────────────┘
         config/niches/* (pure data)  ·  lib/* (cross-cutting utils)  ·  types/*
```

Rules: dependencies point downward only; only repositories import Prisma; services receive a
`TenantContext` and never touch `next/*`. This lets the same services run from Server Actions,
Route Handlers (`/api/v1/*`), the seed script, and background jobs.

### Why a modular monolith
One team, one deploy, transactional provisioning across many tables, and low ops cost. Module
boundaries (no cross-module repository imports; talk via services) keep a later extraction
(e.g. webhook dispatcher as its own worker) straightforward.

## 2. Tenancy model

- **Shared database, shared schema, row-level tenancy** via `tenantId` on every tenant-owned row.
- Workspace selected by URL: `/w/[slug]/...`. `requireTenant(slug)` resolves
  `session.user.id + slug → Membership` (cached per request with React `cache()`), producing:

```ts
type TenantContext = {
  tenantId: string; slug: string; userId: string;
  role: "OWNER" | "ADMIN" | "MANAGER" | "STAFF";
  niche: NicheKey; currency: string; timezone: string;
};
```

- **Defence in depth:** (1) repository signature requires `tenantId`; (2) a Prisma client
  extension in dev/test asserts that every query on a tenant model has `tenantId` in `where`/`data`
  and throws otherwise; (3) optional Postgres RLS policies (V2) using `SET LOCAL app.tenant_id`.
- Workspace switcher lists the user's memberships; the last used slug is stored in a cookie.

## 3. The Niche Blueprint Engine

The heart of the product. A **blueprint** is a typed, versioned config object:

```ts
interface NicheBlueprint {
  key: NicheKey; version: number; name: string; description: string; icon: string;
  terminology: Record<TermKey, { singular: string; plural: string }>;
  pipelines: PipelineBlueprint[];        // stages w/ probability, color, won/lost flags
  fields: FieldBlueprint[];              // target: ENTITY | DEAL | BOOKING
  kpis: KpiBlueprint[];                  // declarative metric DSL (see §3.4)
  automations: AutomationBlueprint[];    // default trigger → action rules
  bookingResources: string[];            // "Chair 1", "Bay 2", "Room A"
  demo: DemoBlueprint;                   // sample records for the demo toggle
}
```

### 3.1 Lifecycle: template → materialised tenant config

```text
 config/niches/dental.ts ──┐
                           ▼
           BlueprintService.provision(tx, tenantId, blueprint, { demo })
                           │  (single $transaction)
   ┌──────────┬────────────┼─────────────┬──────────────┬────────────┐
   ▼          ▼            ▼             ▼              ▼            ▼
 Tenant   Pipeline +   CustomField    KpiDefinition  Automation   demo Entities,
 .terms   Stage rows   Definition                                 Deals, Bookings…
```

Blueprints are **copied, not referenced**. The tenant stores `nicheKey` + `nicheVersion` for
analytics and future "upgrade available" diffs (V2), but every runtime read comes from the
tenant's own rows, so admins can rename, add, and remove anything.

Provisioning is idempotent: it is keyed on `(tenantId, key)` unique constraints and uses
`createMany({ skipDuplicates: true })`, so a retried onboarding never duplicates config.

### 3.2 Terminology resolution

`Tenant.terminology` (JSONB) holds `{ entity: { singular: "Patient", plural: "Patients" }, ... }`.

- **Server:** `getTerms(ctx)` → `t("entity.plural")`.
- **Client:** `<NicheProvider value={{ terms, niche, fields }}>` mounted in the workspace layout;
  `useNiche()` returns `{ t, niche, fieldsFor(target) }`.
- Helper supports interpolation and casing: `t("entity.singular", { case: "lower" })`,
  `t("action.add", { term: "deal" })` → "Add Job Card".
- Sidebar items are declared generically (`{ term: "entity", href: "entities", icon }`) and
  labelled at render, so navigation, page titles, buttons, modals, and empty states adapt.

### 3.3 Dynamic fields & validation (polymorphic metadata)

Core columns (name, email, phone, value, stage…) are real columns. Niche fields live in
`customData JSONB` on `Entity`, `Deal`, `Booking`, keyed by `CustomFieldDefinition.key`.

```text
CustomFieldDefinition[] ──► buildZodSchema(defs) ──► z.object({...}).strict()
         │                         │                          │
         │                         ├── server action validates customData on write
         └──► <DynamicFieldRenderer defs control={form.control} />  (RHF, client)
```

`buildZodSchema` maps type → Zod (e.g. `currency` → `z.coerce.number().nonnegative().multipleOf(0.01)`,
`select` → `z.enum(options)`, `date` → ISO date string), applies `required`, `min`, `max`,
`pattern`, and drops unknown keys. The **same function runs on client and server**, so the UI
and API can never disagree. Removed fields are archived (`archivedAt`) rather than deleted so
historic `customData` stays readable.

Filtering by custom fields uses JSONB operators (`customData->>'insurance_provider' = $1`)
generated from a whitelisted field definition — never from raw client keys.

### 3.4 KPI metric DSL

KPIs are declarative so each niche can define dashboards without new code:

```ts
type KpiMetric =
  | { kind: "count"; source: "entity" | "deal" | "booking" | "task" | "invoice"; where?: KpiFilter }
  | { kind: "sum" | "avg"; source: "deal" | "invoice"; field: "value" | "weighted_value" | "total" | `custom.${string}`; where?: KpiFilter }
  | { kind: "ratio"; numerator: KpiMetric; denominator: KpiMetric };
```

`kpiMetricSchema` (`src/lib/kpi.ts`) validates every stored definition. `AnalyticsService.kpis`
hands each one to `analyticsRepository.evaluate`, which compiles it into **one parameterised SQL
query** (Prisma's aggregate API cannot sum JSONB keys or `value × probability`): tenant scope and
soft-delete filters are always added, deals join live entities and their stage/pipeline, and every
user-controlled value (stage keys, custom keys, dates, timezone) is a bind parameter; keys are
also schema-checked as snake_case before compiling. `weighted_value` = `value × stage.probability / 100`.
Formats: `number | currency | percent | days`.

- **Time:** periods (`7d`, `30d`, `90d`, `mtd`, `ytd`, `next_7d`, `next_30d`) are resolved in the
  **tenant timezone** by pure helpers (`periodRange`, DST-safe), then compared as UTC instants.
  Date-valued custom fields (`due_within_days`, `overdue`) compare against the tenant's local today.
- **Failure isolation:** an invalid or unrunnable definition becomes an `error` on that one card;
  the rest of the dashboard still renders. A ratio with a zero denominator shows "—".
- **Dashboard payload** (`AnalyticsService.dashboard`): KPI results, default-pipeline breakdown
  (count / value / weighted per stage), and a 30-day trend (new records, new deals, won value per
  tenant-local day). Cached by `getCachedDashboard` (`src/server/cache/dashboard.ts`); "My tasks"
  and the setup checklist are per-user and read live.

### 3.5 Automations

A blueprint ships default automations, e.g. dental "Recall due in 14 days → emit
`recall.due` webhook", garage "Job moved to *Ready for pickup* → emit `stage.changed`
(n8n sends WhatsApp)". MVP action types: `emit_webhook`, `create_task`. Triggers are domain
events (§6) plus a scheduled `date_field_due` trigger evaluated by a daily cron.

Implementation (`AutomationService`, Phase 6):
- **Event triggers run inside the emitting transaction.** `WebhookService.emit(tx, …)` queues the
  outbox rows and then calls `AutomationService.onEvent`, which loads enabled automations for that
  event (JSON-path filter on `trigger.event`), checks `stageKey` / `pipelineKey` / `where`
  conditions (`src/lib/automation-match.ts`) against the deal or entity `customData`, and performs
  the action. A failing automation therefore rolls back the business write — by design, so a
  half-applied rule never leaves records out of sync.
- `create_task` assigns the record's owner, else the actor. `emit_webhook` whose name equals the
  triggering event is skipped (it would double-send). Every run writes an audit row
  (`action "run"`, `resourceType "Automation"`), which also feeds "last run / runs in 30 days".
- **Daily `date_field_due`:** `/api/cron/daily` → `runDaily(now)`. For each enabled rule it
  computes "today" in the tenant time zone, looks up records whose date field equals
  `today − offsetDays` (open deals only, live entities, ≤1000 per rule), and runs each in its own
  transaction. Idempotent: `AutomationRun` has `unique(automationId, subjectId, firedOn)` and the
  claim is `INSERT … ON CONFLICT DO NOTHING`, so re-running the cron the same day fires nothing twice.
- Not emitted yet (no module): `task.due`, `appointment.*`, `invoice.paid`. Deleting a stage moves
  its deals without emitting `stage.changed`.

## 4. Request lifecycle (Server Action example: move a Kanban card)

```text
Client (TanStack useMutation)
  1. onMutate: optimistic move in query cache, snapshot previous
  2. call moveDealStageAction({ slug, dealId, toStageId, position })
Server Action
  3. Zod parse input
  4. ctx = await requireTenant(slug)            // auth + membership
  5. requireRole(ctx, "STAFF")
  6. PipelineService.moveDeal(ctx, input)
       a. dealRepository.findById(tenantId, dealId)       // scoped
       b. stageRepository.findById(tenantId, toStageId)   // same tenant + same pipeline
       c. $transaction: update deal, insert Activity(STAGE_CHANGE), AuditLog
       d. if stage.isWon → closedAt, status=WON
       e. WebhookService.emit(tenantId, "stage.changed", payload)  // outbox row
  7. revalidatePath(`/w/${slug}`) only if the stage changed (overview totals)
  8. return { ok: true, data: deal }
Client
  9. onError: rollback to snapshot + toast · onSettled: invalidate board query
```

Middleware (`src/middleware.ts`) only does cheap work: session presence for `/w/*` and
`/onboarding`, redirect to `/login`. Membership checks happen in `requireTenant` (needs DB).

## 5. Caching strategy

| Data                              | Mechanism                                        | Invalidation                         |
| --------------------------------- | ------------------------------------------------ | ------------------------------------ |
| Tenant config (terms, fields, stages, KPIs) | `unstable_cache` keyed `cfg:{tenantId}`, tag `cfg:{tenantId}` | `revalidateTag` on any settings write |
| Membership lookup                 | React `cache()` (per request)                    | n/a                                  |
| Board data                        | RSC render → TanStack Query `initialData`; refetch via `GET /api/w/:slug/board` (30 s stale) | `invalidateQueries(["board", slug])` after writes |
| Dashboard KPIs                    | `unstable_cache` 60 s, tag `kpi:{tenantId}`      | record writes revalidate tag         |
| Static marketing                  | full static                                      | deploy                               |

Tenant config is the hottest read; it's small (< 50 KB) and changes rarely, so caching it
removes ~4 queries from every page. Redis can back the Next data cache when running >1 instance.

## 6. Domain events, webhooks & n8n integration

### 6.1 Transactional outbox
`WebhookService.emit()` does **not** call HTTP. It inserts a `WebhookDelivery` row per matching
enabled endpoint *inside the same transaction* as the business write. A dispatcher drains the
outbox:

```text
 business tx ──► webhook_deliveries (status=PENDING, nextAttemptAt=now)
                          │
     dispatcher (cron route /api/cron/webhooks every 1 min, or a worker)
        SELECT ... FOR UPDATE SKIP LOCKED LIMIT 50
        POST url  (timeout 10s)  headers: X-NicheFlow-Signature, -Event, -Delivery, -Timestamp
        2xx → SUCCEEDED · else → attempt++, backoff 1m,5m,30m,2h,12h (max 6) → FAILED
```

This guarantees no event is lost if the app crashes after commit, and no event is sent for a
rolled-back write. Delivery logs are visible in Settings → Webhooks with "Redeliver".

Implementation (`WebhookDispatcher`, `webhookRepository.claimDue`):
- **Claiming = leasing.** One `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING`
  pushes `nextAttemptAt` forward by the lease, so concurrent dispatchers never take the same row
  and a crashed one's rows come back on their own. `run({ tenantId })` limits a run to one tenant
  (used by tests).
- **Kick after actions.** Record and deal actions call `kickWebhookDispatcher()`, which runs a short
  dispatch via `after()` once the response is sent, so receivers get events within seconds. The
  1-minute cron is the safety net.
- Results: 2xx → `SUCCEEDED` (resets the endpoint's `failureCount`); else retry on the schedule;
  after attempt 6 → `FAILED`. 20 consecutive failures disable the endpoint and set
  `disabledReason`; re-enabling clears the counter. Deliveries for a disabled endpoint are marked
  FAILED ("Endpoint disabled; not sent.").
- Test sends (`sendTest`) are synchronous, flagged `"test": true`, logged as a delivery, and never
  touch `failureCount`. Redeliver copies the payload into a new PENDING row with the same `eventId`.
- Transport: `node:http(s)` with a DNS `lookup` that re-checks the resolved IP (defeats DNS
  rebinding), 10 s timeout, no redirects, 4 KB of response kept.

### 6.2 Security
HMAC-SHA256 over `${timestamp}.${rawBody}` with the endpoint's secret; receivers reject
timestamps older than 5 minutes. Secrets are encrypted at rest (AES-256-GCM with
`ENCRYPTION_KEY`) and shown once on creation (re-revealable by Admin+). Outbound URLs must be
`https` in production and are checked against private IP ranges (SSRF guard) both when saved and
at connect time. `WEBHOOK_ALLOW_PRIVATE_URLS=true` relaxes this for local development only.

### 6.3 n8n / WhatsApp pattern
```text
NicheFlow ──(appointment.scheduled)──► n8n Webhook node ─► verify HMAC (Code node)
     ▲                                     ├─► WhatsApp Cloud API: template "appt_confirm"
     │                                     └─► Wait until startsAt-24h ─► reminder template
     └── n8n HTTP node → NicheFlow REST /api/v1 (API key) to log Activity "WhatsApp sent"
```
Inbound: `/api/v1/*` with workspace API keys (`Authorization: Bearer nf_live_...`, hashed at
rest) lets n8n create leads, log activities, update fields, book appointments and add tasks.

### 6.4 REST API v1
Route handlers stay thin: `apiRoute()` in `src/server/api/http.ts` authenticates the key
(`ApiKeyService.authenticate` → an `ApiContext` that is a normal `ServiceContext` for the key's
creator, with their current role), applies the per-key rate limit, body/JSON checks and
`Idempotency-Key` replay, maps `ApiError`/`ZodError`/service errors to RFC 7807 responses, and after a
write revalidates the KPI tag and kicks the webhook dispatcher. `RestService` adapts the wire format
(cursor pages, `custom[...]` filters, partial PATCH merges, stage keys, wall-clock dates) onto the
same domain services the UI uses, so RBAC, visibility, audit and events are identical for both
entry points. Tenancy comes only from the key.

### 6.5 Scheduled events
`/api/cron/webhooks` (every minute) first claims due tasks (`taskRepository.claimDue`, SKIP
LOCKED, sets `dueNotifiedAt`) and queues `task.due` — timed tasks 1 h ahead, all-day tasks at 09:00
in the tenant zone — then drains the outbox. `/api/cron/daily` flips SENT invoices whose due date
has passed in the tenant's calendar to OVERDUE, runs `date_field_due` automations and purges
idempotency records older than 24 h.

## 6a. Bookings, tasks and invoices

- **Bookings.** Forms take a wall-clock date + time in the workspace zone; `zonedToUtc`
  (`src/lib/time.ts`) converts once on the server. Overlap checks (same resource, or same assignee,
  among SCHEDULED/CONFIRMED/COMPLETED) run under a per-tenant `pg_advisory_xact_lock`, so two
  concurrent bookings cannot both pass. The week calendar lays out overlapping blocks in columns
  (`src/lib/calendar-layout.ts`). Status/time changes emit `appointment.updated`, cancellations
  `appointment.cancelled`.
- **Tasks.** A task is all-day (stored at 12:00 UTC of its date, so it is the same calendar day in
  every zone from UTC−11 to UTC+11) or timed (exact instant). `taskDue`/`dueLabel` in
  `src/lib/tasks.ts` decide overdue/today in the tenant zone for every list.
- **Quotes & invoices.** One `Invoice` model with `kind`. Totals are computed in integer cents
  from line items (`src/lib/invoices.ts`), never trusted from the client. Numbers come from the
  highest existing number + 1 under an advisory lock per tenant + kind. Status moves follow
  `INVOICE_TRANSITIONS`; PAID and VOID need `invoices.settle` (MANAGER+). An accepted quote converts
  once into a draft invoice. `/print/[slug]/invoices/[id]` renders outside the app shell, always
  light, for the browser's print-to-PDF.

## 6b. Exports, search and workspace data (Phase 8)

- **CSV exports.** `ExportService.prepare(ctx, resource, params)` checks `records.export`
  (MANAGER+) and validates params before the response starts; `rows()` is an async generator over
  the same service list/page calls the screens use (so `ownerScope` and filters apply), paged 500
  at a time and streamed through a `ReadableStream` pull. UTF-8 BOM for Excel, CRLF rows, cells
  starting with `= + - @` tab or CR get a leading `'` (formula injection) unless they are plain
  numbers. Capped at 50 000 rows (a final line says so); bookings need a range ≤ 366 days. Each
  export writes an `export` audit row with filters and row count.
- **Global search.** `SearchService.global` runs five small tenant-scoped queries in parallel
  (records by name/email/phone, deals by title or record, invoices/quotes by number or record,
  bookings, tasks — staff visibility applied to each) and returns typed hits with a deep link
  (`?open=<id>`). The ⌘K / Ctrl+K palette debounces 180 ms, aborts stale requests, and also
  lists "Go to" and "Create" commands.
- **Custom Niche Builder.** The client edits a `BuilderDraft` (`src/lib/custom-builder.ts`);
  `buildBlueprint(draft, base)` derives stable keys, recolours stages, keeps the base template's
  other pipelines and field extras, drops KPIs/automations that reference removed stages or
  fields, and validates with `validateBlueprint`. The server validates again
  (`TenantService.createWorkspace`) — the client result is never trusted.
  `BlueprintService.exportFromTenant` rebuilds a blueprint from the tenant's DB config for the
  JSON download; the same parser (`parseImportedBlueprint`) reads it back.
- **Sample data.** Demo records are flagged `Entity.isDemo`; "Clear sample data" (ADMIN+) deletes
  them and cascades to their deals, bookings, tasks and invoices.
- **Workspace deletion & retention.** Owner-only, confirmed by typing the slug: sets
  `Tenant.deletedAt`, revokes API keys, disables webhooks, drops pending invites. Members lose
  access at once (membership lookups ignore deleted tenants). `/api/cron/daily` hard-deletes
  tenants, and entities/deals/bookings, soft-deleted more than 30 days ago
  (`WorkspaceAdminService.RETENTION_DAYS`). Owners can first download everything as one JSON
  document (`workspace.export`), streamed page by page; secrets and password hashes are excluded.

## 6c. Email, notifications and share links (Phase 9)

- **Email outbox.** Nothing sends mail inside a request. Services call
  `emailRepository.enqueue(tx, tenantId, …)` in the same transaction as the change that causes the
  mail, writing an `EmailMessage` row (`PENDING`). `EmailDispatcher.run()` leases due rows with
  `FOR UPDATE SKIP LOCKED` (safe with several instances), sends through the configured transport
  and marks them `SENT`, or retries after 1 m → 5 m → 30 m → 2 h (5 attempts). SMTP 5xx answers are
  permanent (`FAILED` at once); mail for a deleted workspace is never sent. It runs after the
  response via `kickDispatchers()` (`after()`, together with the webhook dispatcher) and every
  minute from `/api/cron/webhooks`.
- **Transports** (`src/server/email/transport.ts`): `smtp` (nodemailer, `SMTP_URL`) or `log`
  (prints to the server log and marks the mail sent — the default without `SMTP_URL`; warns once
  in production). The `From` is `"<Workspace> via NicheFlow" <EMAIL_FROM>`; replies go to the
  member who acted (`Reply-To`). Templates are built by `renderEmail()` (`src/lib/email.ts`):
  inline-styled HTML plus a plain-text part, every interpolated value escaped, subjects stripped
  of CR/LF. Settings → General shows the transport and the last 20 messages.
- **What sends mail:** member invites (link to `/invite/<token>`), "Email" on an invoice or quote,
  and notifications the member has not switched off.
- **In-app notifications.** `NotificationService.notify(tx, …)` writes a `Notification` for the
  member and, unless their `Membership.notificationPrefs.email[type] === false`, queues an email.
  Types: `task.assigned`, `task.due`, `entity.assigned`, `deal.assigned`, `booking.assigned`,
  `booking.requested` (a client books, confirms or cancels online, Phases 12–13), `quote.responded`.
  Nobody is notified about their own action. The bell (sidebar / mobile header) polls
  `/api/w/:slug/notifications` every 60 s and on focus; `/w/:slug/notifications` lists all and
  holds the email preferences. Read notifications are purged after 90 days.
- **Share links.** "Copy link" or sending an invoice/quote creates a 32-byte random token; the DB
  keeps its SHA-256 (`shareTokenHash`, looked up) and an AES-GCM copy (`shareTokenEnc`) so the
  same link can be shown again. `/share/invoices/<token>` is public, `noindex`,
  `no-referrer`, and shows only the document (workspace name, record name/contact, lines,
  totals). It records the first view (`viewedAt`, "Viewed by client" in the drawer). A void
  document says so; deleting the record or workspace makes the link 404.
- **Rate limits.** `RateLimiter` (fixed window) stores counters in `rate_limit_buckets` with one
  atomic upsert per hit, so limits hold across instances; it fails open if the store errors.
  Login: 10 failures per email and 100 per IP per 15 min; sign-up: 10 per IP per hour; REST API:
  600 per key per minute. `RATE_LIMIT_STORE=memory` keeps counters in process (tests / one box).

## 6d. CSV import (Phase 9)

`/w/:slug/entities/import` (MANAGER+, `records.import`). The browser parses the file
(`parseCsv`: RFC 4180, BOM, `,` `;` or tab, ≤ 10 000 rows / 5 MB) and guesses a mapping from
headers to core fields (name, first/last name, email, phone, tags, kind, owner) and custom fields
(`guessMapping`). Rows go to `importEntitiesAction` in chunks of ≤ 250 — first as a dry run that
reports per row (`ready`, `update`, `duplicate`, `error`), then for real. The server re-validates
everything with the same Zod schemas as the record form (`entityCoreSchema`,
`buildCustomDataSchema`); the client's parsing is never trusted. Duplicates (same email or
normalised phone, in the file or in the workspace) are skipped, updated (fill-in, tags unioned,
nothing cleared) or created anyway. Owners are matched by member email. Imported records get
`source = "import"` and an optional batch tag; one `import` audit row is written per chunk.
Imports do not fire webhooks, automations or notifications (a bulk load would flood them).

**Deals** (`/w/:slug/pipeline/import`, Phase 11) use the same wizard, chunking and dry run with
`importDealsAction` → `DealImportService`. The user picks the pipeline; columns map to title,
value, stage (name or key; empty → first stage; won/lost stages set status and `closedAt`), owner,
expected close date, DEAL custom fields and the record (`record_name/email/phone`). A row's record
is found by email, else phone, else — for rows with neither — by an exact name that
matches exactly one record. Missing records are created (`source = "import"`, batch tag) unless
"Create records" is off; rows for the same new record share it. Duplicates = the same record
already has a live deal with the same title in that pipeline (or an earlier row in the file):
skip, update (value, stage, close date, owner, custom fields; nothing cleared) or create. Cards
are appended to their column under the stage row locks. No events, activities or notifications.

## 6e. Password reset, quote responses and Trash (Phase 10)

- **Password reset.** `/forgot-password` → `requestPasswordResetAction` always answers "check your
  email" (no account enumeration; 3 requests per email and 20 per IP per hour). A known email gets
  a 32-byte token (SHA-256 stored in `PasswordResetToken`, 60 min, single use; older unused tokens
  are deleted) mailed as `/reset-password/<token>` through the outbox as *system* mail
  (`EmailMessage.tenantId = null`, From "NicheFlow"). Resetting sets the hash, bumps
  `User.sessionVersion`, clears the login lockout, emails a "password changed" notice and signs the
  user in.
- **Session revocation.** The JWT carries `sv` (the session version at sign-in). The Node-side
  `jwt` callback in `src/auth.ts` re-reads the version and returns `null` (signed out) when it no
  longer matches. Middleware only checks that a session cookie exists; the "already signed in →
  /app" redirect lives in the login/signup pages (`redirectIfSignedIn`) so a revoked cookie cannot
  cause a redirect loop.
- **Quote responses.** A SENT (or DRAFT) quote's share page shows Accept/Decline with the client's
  name and an optional note (`respondToQuoteAction`, 20 per IP per hour, refused once the quote is
  past its valid-until date in the tenant zone). The response sets the status, `respondedAt/Name/
  Note`, a SYSTEM activity and an audit row with no actor, emits `quote.accepted`/`quote.declined`
  (`response.source = "client"`; staff using "Mark accepted/declined" emit `"staff"`), runs
  automations and notifies the record owner (else owners/admins) with `quote.responded`.
  Services accept an `EventActor` (`membershipId: null` for these public events).
- **Trash.** `TrashService` lists soft-deleted records, deals and bookings (MANAGER+,
  `records.delete`) with who deleted them (from the audit log) and the purge date. Restore
  checks the parent record is not itself deleted and re-runs the booking conflict check under the
  booking lock; it writes a `restore` audit row and re-emits `appointment.scheduled`
  (`reason: "restored"`) for active bookings. "Delete forever" (`trash.purge`, ADMIN+) hard-deletes
  and writes `purge`.

## 6f. Digest emails (Phase 11)

Each member picks a digest on `/w/:slug/notifications` (`notificationPrefs.digest`: `daily` —
the default —, `weekly` on Mondays, or `off`). `/api/cron/digests` (every 15 min) runs
`DigestService.runDue`: per live workspace, between 07:00 and 12:00 local (a missed morning is
skipped, never sent at night), each member whose period key (`d:<date>` / `w:<monday>`) differs
from `Membership.digestSentKey` is claimed with a conditional update in the same transaction
that queues the email, so overlapping runs send it once. Content (`buildDigest`, pure, escaped):
the member's overdue tasks, tasks due today/this week and their bookings in the period (in
workspace time), unread notification count, and for MANAGER+ what happened yesterday / in the last
7 days (new records, new deals and value, won/lost, invoices paid, overdue invoices now). Empty
digests are claimed but not sent. "Email me one now" (`sendDigestNowAction`) sends the current
period immediately, even if empty, without touching the schedule (5 per hour).

## 6g. Public booking page (Phase 12)

Admins configure it in Settings → Booking page (`settings.general`); the config is
`Tenant.settings.bookingPage` (`bookingPageSchema` in `src/lib/booking-page.ts`): on/off, heading,
intro, up to 20 services (stable `id`, name, 5–480 min in steps of 5, description, display-only
price, optional resource from Settings → General, optional members who provide it), opening hours
per weekday in the workspace zone, start-time step (15/30/60), minimum notice, horizon (≤ 90
days), gap between bookings, auto-confirm, phone required, confirmation note. Saving checks
resources and members belong to the workspace and writes a `settings_change` audit row
(`BookingPage`). Stored config that no longer parses reads as "off".

`/book/:slug` (public, light style like share pages; 404 while off) lists services and bookable
dates; times come from the server (`bookingSlotsAction`) via the pure slot engine
`computeSlots`: inside opening hours, after the notice period, no overlap (± gap) with an active
booking on the service's resource; with members, one must be free (the least-booked that day is
assigned); with neither, any active booking blocks the time. DST: one slot per instant.

`createPublicBookingAction` → `PublicBookingService.book`, in one transaction under the tenant's
booking advisory lock: recompute the slot against fresh bookings (a taken slot is refused),
find the client's record by email, else by phone on a record without an email (families share
phones), else create it (`source: "booking_page"`, tag `online-booking`, owner = assignee), and
create the booking (`source: "booking_page"`, SCHEDULED or CONFIRMED, notes = who booked + their
note, `manageTokenHash` = SHA-256 of a 256-bit token). Then a SYSTEM activity, actor-less audit,
`appointment.scheduled` (`source: "booking_page"`, so automations run), a `booking.requested`
notification to the assignee (else owners/admins) and the client's `booking.confirmation`
email with `/book/:slug/manage/:token`. Abuse controls: a honeypot field, 10 bookings per IP per
hour, 5 per email per workspace per day, 300 slot lookups per IP per hour.

`/book/:slug/manage/:token` (`noindex`, `no-referrer`) shows the booking; while it is
SCHEDULED/CONFIRMED and in the future the client can cancel with an optional reason
(`cancelPublicBookingAction`, 20 per IP per hour): status CANCELLED, the reason appended to the
notes, activity, audit, `appointment.cancelled` (`reason: "client_cancelled"`), notification, and
a `booking.cancelled` email. Manage links keep working after the page is turned off. Staff see a
"Booked online" badge in the booking drawer.

## 6h. Client booking reminders (Phase 13)

Settings → Booking page → Client reminders (ADMIN) stores `Tenant.settings.bookingReminders`
(`{ enabled, hoursBefore 1–168 (default 24), note }`, `src/lib/booking-reminders.ts`). It applies
to every SCHEDULED/CONFIRMED booking, whoever made it. The every-minute `/api/cron/webhooks`
runs `BookingReminderService.runDue`: one SQL statement claims due bookings across tenants
(`startsAt` within the tenant's lead time and still ahead, `reminderSentAt` null, workspace live,
reminders on) with `FOR UPDATE SKIP LOCKED`, stamping `reminderSentAt` in the same transaction
that sends — so a reminder goes once. Skipped: bookings made in the last 15 minutes, and
booking-page bookings made inside the window (they just got their confirmation). Moving a
booking (`BookingService.update` with a new start) clears `reminderSentAt`.

For each claimed booking: the manage link is reused (`manageTokenEnc`, AES-GCM) or minted (staff
bookings get one now, so any client can confirm/cancel); when the record has an email a
`booking.reminder` email (confirm/cancel button, optional note) and a SYSTEM activity are
written; and `appointment.reminder_due` is queued for webhooks either way (`reminder: {
hoursBefore, emailed, manageUrl }`) — the hook for WhatsApp/SMS through n8n, with no SMS provider
in the app. Like `task.due`, cron events reach webhooks only, not automations.

The manage page (`/book/:slug/manage/:token`) now also offers "I'll be there"
(`confirmPublicBookingAction`: SCHEDULED → CONFIRMED, activity, actor-less audit,
`appointment.updated` with `changes.status` and `source: "client"`, `booking.requested`
notification) and "Add to calendar" (`/book/:slug/manage/:token/calendar.ics`, `src/lib/ics.ts`:
UTC times, escaped and folded lines, STATUS follows the booking). The drawer shows "Reminder sent".

## 6j. Account security (Phase 16)

`/account` (any signed-in user; `AccountService`, `accountRepository`, user id from the session only):

- **Profile:** name. Email changes go through support (no self-service change yet).
- **Email verification:** sign-up queues `email.verify` (48 h single-use link → `/verify-email/[token]`);
  Google sign-in marks the address verified. Until confirmed the workspace shell shows a banner with
  "Resend"; sending invites (Settings → Members) and emailing invoices/quotes are refused
  (`assertEmailVerified`, action layer) as an anti-abuse gate. Onboarding invites are still allowed.
- **Password change:** needs the current password (rate limited per user), bumps `sessionVersion`
  (every session ends, this one too → `/login?changed=1`), emails `password.changed`.
- **Two-factor (TOTP, RFC 6238, `src/lib/totp.ts`):** set-up stores an encrypted pending secret and
  shows a QR code (`qrcode`, PNG data URL) and the key; the first code turns it on and returns 10
  recovery codes once (hashed). Password sign-in then has a second step: `authorize` throws
  `2fa_required` after a correct password, and accepts an app code (±1 step, each step once via
  `totpLastStep`, claimed race-safely) or a recovery code (single use). Wrong codes count as login
  failures. Turning off needs password + code; new recovery codes need an app code. On/off are emailed.
  Google sign-in relies on Google's own 2-step verification.
- **Sign out everywhere:** bumps `sessionVersion`.
- **Delete account:** password + typing DELETE. Refused while the user is the only owner of a live
  workspace (listed with links). Otherwise memberships cascade, owned records become unassigned
  (`SetNull`), an actor-less audit row is written in each workspace, and a goodbye email is queued.

## 6k. Plans and limits (Phase 17)

Plan per workspace: `Tenant.plan` (`free` | `pro` | `business`), `planUntil?` (end of the trial or
paid period; null = no end), `planTrial`, `planNote` (operator's payment reference). Plans, prices,
limits and features live in `src/config/plans.ts`; resolution is pure (`effectivePlan` in
`src/lib/plan.ts`): **a plan past its `planUntil` behaves exactly like Free**. Nothing is ever
deleted or hidden because of a plan; only *adding* is limited and paid features pause.

- **Trial:** `TenantService.createWorkspace` starts every new workspace on Pro for `TRIAL_DAYS` (14).
  Workspaces that existed before Phase 17 were moved to Business with no end date (migration).
- **Limits** (`PlanService.assertRoom`/`room`, under a `SELECT … FOR UPDATE` on the tenant row so
  parallel requests can't both take the last place; the row lock is always taken *before* the
  booking advisory lock):
  - members = memberships + open invitations (an invite reserves a seat). Checked on invite and
    again on accept (the plan may have shrunk).
  - records = live, non-sample entities. Checked on manual create (UI, REST, deal quick-add) and per
    row in record and deal imports (dry run included: "Plan limit: …" row errors). Records the public
    booking page creates are never blocked.
  - bookings per calendar month (UTC), every booking created that month, cancelled or deleted
    included. Checked on staff create and on the public page (the client sees only "Online booking
    is unavailable right now. Please contact <workspace> directly.").
  Errors are `PlanLimitError` (code `FORBIDDEN`), with a message that names the limit and the
  "Plan & usage" page.
- **Features:** `api` — new keys refused, REST answers 403 with the reason; `webhooks` — new
  endpoints refused, `enqueueEvent` queues nothing (existing endpoints stay, nothing is replayed
  later); `bookingReminders` — `claimDue` only picks tenants whose plan (not expired) includes them.
  Settings pages show a notice (`PlanFeatureNotice`) above those forms.
- **Settings → Plan & usage** (`/w/[slug]/settings/plan`, ADMIN+): plan, status, end date, usage
  meters, features, "Upgrade" = mailto `SUPPORT_EMAIL` with the slug, link to `/pricing`.
- **Operator console** `/admin` (`OperatorService`): only for emails in `PLATFORM_ADMIN_EMAILS` that
  are verified, and in production with two-factor on; everyone else gets 404 (not linked anywhere,
  `noindex`, disallowed in robots). Lists workspaces (search by name, slug or owner email), sets
  plan / paid-until (UTC end of day) / trial / note. Each change writes an actor-less `plan_change`
  audit row in the workspace with the operator's email and before/after.
- **Emails** (`PlanService.runNotices`, from `/api/cron/daily`): owners get `plan.ending` 3 days
  before `planUntil` and `plan.ended` after it (within 7 days), once per end date (claimed through
  `Tenant.planNoticeKey`, reset whenever the operator changes the plan).

## 6l. Booking import (Phase 18)

`/w/:slug/bookings/import` (`records.import` = MANAGER+; "Import" on the Bookings page) uses the
same `ImportWizard` (`kind="booking"`), chunking and dry run: `importBookingsAction` →
`BookingImportService`, pure parsing in `src/lib/booking-import.ts`.

- **Columns:** date (alone, or with a time: `2027-01-31 14:30`, ISO), start time (`14:30`,
  `2:30 pm`, `1430`), end time *or* duration (`45`, `1h30`, `1.5 h`; default 30 min, 5 min–24 h),
  title (default: the workspace's word for a booking), status (scheduled/booked, confirmed,
  completed/attended, cancelled, no-show/DNA), with (member email), resource (must be one of the
  workspace's resources when it has a list), notes, BOOKING custom fields, and the record
  (`record_name/email/phone`). Dates follow the chosen format (ymd/dmy/mdy); **all times are
  wall-clock in the workspace time zone** (an offset in the file is ignored).
- **Records:** found and created exactly like the deal import (email → phone → unique name for
  rows with neither; created ones get `source = "import"` and the batch tag, owner = the row's
  member or the importer).
- **Duplicates:** same record and same start instant (existing live booking or earlier row):
  skip, update (title, end, status, member, resource, notes, custom fields; nothing cleared) or create.
- **Double bookings:** checked (member or resource, active statuses) only for future, active rows.
  Past rows are history and imported as they were. Rows without a member stay unassigned.
- **Plan:** created records use the records allowance; future bookings use the monthly booking
  allowance. Imported history (`source = "import"` and starting before it was created) is not
  counted in `bookingsSince`.
- One `import` audit row per real chunk; no events, activities, notifications or client emails.
  Imported future bookings do get client reminders when reminders are on.

## 6m. Online payments: Stripe and PayPal (Phase 19)

Two uses, one `Payment` table and one `PaymentService`:

- **Plan payments** (platform account, keys in env: `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET`,
  `PAYPAL_CLIENT_ID` + `PAYPAL_CLIENT_SECRET` + `PAYPAL_MODE`). Settings → Plan & usage shows
  "Pay online" (OWNER only, `workspace.billing`) for Pro/Business, 1 month or 12 months (12 = 10 ×
  monthly, `YEAR_MONTHS_CHARGED`). Prepaid, **no auto-renew**. On success `extendPlanUntil`
  extends from the current end for the same paid plan; a trial, another plan or a lapsed plan starts
  today. Writes `planNote` "Paid online · Stripe · <ref>", a `plan_change` audit row and a
  `plan.paid` receipt email to the owners. Only providers with platform keys are offered.
- **Invoice payments** (each workspace's own account): Settings → Payments (`settings.payments` =
  ADMIN). Stripe secret/restricted key (+ optional webhook signing secret, endpoint
  `/api/payments/stripe/webhook/<tenantId>`), PayPal client id/secret + live/sandbox. New keys are
  pinged before saving; stored AES-GCM-encrypted in `Tenant.paymentConfig` (never exported; a blank
  secret keeps the saved one). The share page `/share/invoices/<token>` shows "Pay by card" /
  "Pay with PayPal" for DRAFT/SENT/OVERDUE invoices. PayPal is hidden for currencies it doesn't
  accept (`PAYPAL_CURRENCIES`, e.g. PKR). Public start is rate-limited (20/h per IP).
- **Flow:** hosted checkout only (Stripe Checkout Session `mode=payment`, PayPal Orders v2
  `intent=CAPTURE`), plain `fetch`, no SDKs (`src/server/payments/gateways.ts`). A `Payment` row is
  created PENDING first; its id is the idempotency key and the return URL
  (`/api/payments/return/<id>`). **The provider is the source of truth:** the return URL, Stripe
  webhooks (signature checked, 5 min tolerance) and the cron only call `PaymentService.confirm`,
  which asks the provider (PayPal: captures an APPROVED order) and applies the result once
  (`claimPaid`: PENDING/FAILED/EXPIRED → PAID in the transaction). Amount and currency must match
  in minor units (`toMinor`, zero- and three-decimal currencies handled).
- **Applying an invoice payment:** status PAID + `paidAt`, SYSTEM activity "<client> paid online via
  Stripe · amount", actor-less audit, `invoice.paid` event with a `payment` field, `invoice.paid`
  notification to the owner. If the invoice changed (total differs), is no longer payable or was
  already paid, the money is recorded but the invoice is not touched: a note on the payment and a
  "Payment needs attention" notification instead.
- **Cancel** on the provider page marks the payment EXPIRED. `/api/cron/webhooks` runs
  `PaymentService.reconcile()`: re-checks PENDING payments younger than 48 h, expires older ones.

## 7. Auth

Auth.js v5, JWT strategy (edge-friendly middleware), Prisma adapter for users/accounts.
Credentials provider verifies bcrypt hash; Google provider links by verified email. The JWT
holds `userId` and the session version only — never roles or tenant (roles change, and a user
has many tenants). See §6e for reset and revocation.

## 8. Observability & ops
Structured JSON logs with `tenantId`, `userId`, `requestId`; Sentry for errors; `AuditLog`
table for business-level history; webhook delivery table doubles as integration log.

## 9. Key decisions (ADR summary)

| # | Decision                                   | Alternatives                 | Reason                                         |
|---|--------------------------------------------|------------------------------|------------------------------------------------|
| 1 | Row-level tenancy                          | Schema/DB per tenant         | Cheap, simple migrations, thousands of tenants |
| 2 | JSONB `customData` + definitions table     | EAV rows                     | 1 row per record, GIN-indexable, simpler reads |
| 3 | Copy blueprint into tenant rows            | Reference + overrides        | Full admin freedom, no runtime merge logic     |
| 4 | Transactional outbox for webhooks          | Fire-and-forget fetch        | No lost/phantom events                         |
| 5 | Fractional `position` (float) for Kanban   | Integer reindexing           | O(1) writes per move                           |
| 6 | Declarative KPI DSL                        | Code per niche               | New niches need zero code                      |
