# 05 — API, Server Actions & Webhooks

Two entry surfaces share the same services:

1. **Server Actions** (`src/server/actions/*`) — used by the app UI.
2. **REST API v1** (`src/app/api/v1/*`) — used by n8n / Make / Zapier / custom code, authenticated
   with workspace API keys.

Plus **outbound webhooks** for event-driven automation.

## 1. Conventions

### Result envelope (Server Actions)
```ts
type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION" | "CONFLICT";
      fieldErrors?: Record<string, string[]> };
```

### REST
- Base: `/api/v1`. JSON only (`Content-Type: application/json`, bodies ≤ 256 KB).
  `Authorization: Bearer nf_live_<32 chars>`. The key determines the tenant (no tenant id in URLs)
  and acts as the member who created it, with that member's **current** role and visibility
  (removing the member deletes the key). Keys are created in Settings → API (ADMIN+, ≤ 10 active),
  shown once, stored as SHA-256 + a 12-char display prefix; `lastUsedAt` is updated at most once a
  minute.
- Errors: RFC 7807 `application/problem+json`
  `{ "type", "title", "status", "detail", "errors": [{ "field", "message" }] }` —
  400 bad query/JSON · 401 missing/invalid/revoked key · 403 role ·
  404 not found **or another tenant's id** · 409 conflict / idempotent request in flight ·
  413 body too large · 415 not JSON · 422 validation (incl. booking clashes) · 429 rate limited.
- Idempotency: `Idempotency-Key` (1–255 printable ASCII) on POST. The first **successful**
  response is stored for 24 h and replayed with `Idempotent-Replayed: true`; the same key with a
  different method/path/body → 422; while the first request is still running → 409. Failed requests
  release the key so a corrected retry can reuse it. Records are purged by the daily cron.
- Rate limit: 600 requests/min per key, fixed 60 s window, counted in Postgres
  (`rate_limit_buckets`) so the limit holds across instances; every response carries
  `X-RateLimit-Limit/Remaining/Reset`, a 429 adds `Retry-After`. If the store errors the request
  is allowed (fail open).
- Writes run through the same services as the UI (RBAC, visibility, audit, events), then queue a
  webhook dispatch via `after()` and revalidate the dashboard KPI cache.
- Timestamps ISO 8601 UTC; money as decimal strings (`"1250.00"`); calendar dates `YYYY-MM-DD`;
  booking/task wall-clock times (`date` + `startTime`, `dueDate` + `dueTime`) are in the workspace
  time zone (`GET /me` → `workspace.timezone`).

### Pagination, filtering
Cursor pagination (newest first, stable under inserts):
```
GET /api/v1/entities?limit=50&cursor=<id from nextCursor>
  &q=ali                       # name/email/phone search
  &tag=vip&owner=me
  &custom[insurance_provider]=Jubilee
  &custom[next_recall_date][lte]=2027-01-31
→ { "data": [...], "nextCursor": "…" | null, "total": 123 }
```
`custom[key]` / `custom[key][gte|lte]` are translated to the app's `f.<key>[.op]` filters and
whitelisted to the tenant's `filterable` field definitions (unknown keys are ignored); equality is
`eq` for select/boolean, `contains` for multiselect, case-insensitive `icontains` for text.
`limit` 1–100 (default 25), otherwise 400.

## 2. Shared Zod schemas (`src/lib/validation/*`)

```ts
export const idSchema = z.string().cuid();

export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
  sort: z.string().regex(/^-?[a-zA-Z]+$/).default("-createdAt"),
  q: z.string().trim().max(100).optional(),
});

export const entityInputSchema = z.object({
  kind: z.enum(["PERSON", "ORGANIZATION"]).default("PERSON"),
  name: z.string().trim().min(1).max(200),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().trim().max(40).optional(),
  ownerId: idSchema.optional(),
  tags: z.array(z.string().max(40)).max(20).default([]),
  customData: z.record(z.unknown()).default({}), // re-validated by buildCustomDataSchema(defs)
});

export const dealInputSchema = z.object({
  entityId: idSchema,
  pipelineId: idSchema,
  stageId: idSchema,
  title: z.string().trim().min(1).max(200),
  value: z.coerce.number().nonnegative().max(1e12).default(0),
  expectedCloseAt: z.coerce.date().optional(),
  ownerId: idSchema.optional(),
  customData: z.record(z.unknown()).default({}),
});

export const moveDealSchema = z.object({
  dealId: idSchema, toStageId: idSchema,
  beforeId: idSchema.nullable(), afterId: idSchema.nullable(), // neighbours → fractional position
});

export const bookingInputSchema = z.object({
  entityId: idSchema, dealId: idSchema.optional(),
  title: z.string().min(1).max(200),
  startsAt: z.coerce.date(), endsAt: z.coerce.date(),
  resource: z.string().max(60).optional(), assigneeId: idSchema.optional(),
  customData: z.record(z.unknown()).default({}),
}).refine(b => b.endsAt > b.startsAt, { path: ["endsAt"], message: "End must be after start" });

export const customFieldDefinitionSchema = z.object({
  target: z.enum(["ENTITY", "DEAL", "BOOKING"]),
  key: z.string().regex(/^[a-z][a-z0-9_]{1,47}$/),
  label: z.string().min(1).max(60),
  type: z.enum(["text","textarea","number","currency","date","datetime","boolean","select","multiselect","email","phone","url"]),
  options: z.array(z.string().min(1).max(60)).max(100).optional(),
  required: z.boolean().default(false),
  showOnCard: z.boolean().default(false),
  filterable: z.boolean().default(false),
}).refine(f => !["select","multiselect"].includes(f.type) || (f.options?.length ?? 0) > 0,
  { path: ["options"], message: "Select fields need at least one option" });

export const webhookEndpointSchema = z.object({
  url: z.string().url().refine(u => u.startsWith("https://") || process.env.NODE_ENV !== "production"),
  description: z.string().max(200).optional(),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
});
```

## 3. Server Actions (UI contract)

| Action | Min role | Input | Output |
| --- | --- | --- | --- |
| `createWorkspaceAction` | (authed) | `{ name, slug, nicheKey, currency, timezone, country, demoData }`, `invites?: { email, role: ADMIN\|MANAGER\|STAFF }[]` (≤10, unique) | `{ slug, invited, inviteErrors }` |
| `switchWorkspaceAction` | STAFF | `{ slug }` | void (sets cookie) |
| `createEntityAction` / `updateEntityAction` | STAFF | `entityInputSchema` (+ `id`) | `Entity` |
| `deleteEntityAction` | MANAGER | `{ id }` | void (soft) |
| `createDealAction` / `updateDealAction` | STAFF | `dealInputSchema` | `Deal` |
| `moveDealStageAction` | STAFF | `moveDealSchema` | `{ id, stageId, position, status, stageChanged }` |
| `quickAddDealAction` | STAFF | `quickAddDealSchema` (`{ stageId, name, phone?, value? }`) | `{ id, entityId, reusedEntity }` |
| `deleteDealAction` | MANAGER | `{ id }` | void (soft) |
| `searchEntitiesAction` | STAFF | `q` | `{ id, name, phone }[]` (record picker, max 10) |
| `createBookingAction` / `updateBookingAction` | STAFF | `bookingInputSchema` (wall-clock `date` + `startTime` in the workspace zone, `durationMinutes` 5–720, `resource` from Settings → General when that list is non-empty) | `{ id }` — overlapping SCHEDULED/CONFIRMED/COMPLETED bookings on the same resource or assignee are rejected under a per-tenant advisory lock |
| `setBookingStatusAction` | STAFF | `(id, status)` | void — re-activating a cancelled/no-show booking re-checks conflicts |
| `deleteBookingAction` | MANAGER | id | void (soft; emits `appointment.cancelled` with `reason: "deleted"`) |
| `entityDealsAction` | STAFF | entityId | deal picker options for that record |
| `logActivityAction` | STAFF | `{ type, body, entityId?, dealId? }` | `Activity` |
| `createTaskAction` / `updateTaskAction` | STAFF | `createTaskSchema`: `{ title, description?, dueAt?: date, dueTime?: "HH:MM", priority, assigneeId?, entityId?, dealId? }` — no time ⇒ all-day | `{ id }` — staff cannot reassign other people's tasks |
| `setTaskCompletedAction` / `deleteTaskAction` | STAFF / MANAGER or assignee | `(id, completed)` / id | void |
| `createInvoiceAction` / `updateInvoiceAction` | STAFF | `invoiceInputSchema`: `{ kind: INVOICE\|QUOTE, entityId, dealId?, issuedAt, dueAt?, taxRate, lineItems[1..100]{ description, quantity, unitPrice }, notes? }` | `{ id }` — update only while DRAFT |
| `setInvoiceStatusAction` | STAFF (SENT/ACCEPTED/DECLINED) · MANAGER (`invoices.settle`: PAID/VOID) | `(id, status)` | `{ status }` — PAID emits `invoice.paid`; ACCEPTED/DECLINED on a quote emit `quote.accepted`/`quote.declined` (`response.source: "staff"`) |
| `convertQuoteAction` | STAFF | quote id (ACCEPTED, once) | `{ id }` of the new DRAFT invoice |
| `deleteInvoiceAction` | MANAGER | id (DRAFT only — otherwise void it) | void |
| `sendInvoiceAction` | STAFF | `sendInvoiceSchema`: `{ id, to?, message? (≤2000) }` — `to` defaults to the record's email; not for VOID | invoice view + `to` — queues the email (lines + share link, `Reply-To` = sender), DRAFT → SENT, EMAIL activity, `send` audit row |
| `invoiceShareLinkAction` | STAFF | id (not VOID) | `{ url }` — public `/share/invoices/<token>`; the same link every time |
| `respondToQuoteAction` | public (share token) | `(token, quoteResponseSchema)`: `{ decision: accept\|decline, name (2–80), note? (≤1000) }` | `{ status, number }` — DRAFT/SENT quotes only, refused after the valid-until date; 20 per IP per hour; emits `quote.accepted`/`quote.declined` (`response.source: "client"`) and notifies the record owner |
| `requestPasswordResetAction` | public | `forgotPasswordSchema` `{ email }` | always `{ redirectTo: "/forgot-password?sent=1" }` (no account enumeration; 3/email, 20/IP per hour) |
| `resetPasswordAction` | public (reset token) | `(token, resetPasswordSchema)` `{ password (≥8), confirm }` | `{ redirectTo }` — signs the user in; other sessions end (`sessionVersion` bump) |
| `restoreFromTrashAction` | MANAGER (`records.delete`) | `(type: entity\|deal\|booking, id)` | void — refused while the parent record is in the Trash, or (bookings) when the slot is now taken |
| `purgeFromTrashAction` | ADMIN (`trash.purge`) | `(type, id)` | void — hard delete, `purge` audit row |
| `importEntitiesAction` | MANAGER (`records.import`) | `importChunkSchema`: `{ mapping, rows[≤250][], firstRow, mode: skip\|update\|create, dateFormat: ymd\|dmy\|mdy, tag?, dryRun }` | `{ results: { row, status, message?, id? }[], counts }` — dry run writes nothing |
| `markNotificationsReadAction` | STAFF | `(slug, ids?)` — own notifications only; omit `ids` for all | `{ updated }` |
| `bookingSlotsAction` | public | `(slug, { serviceId, date })` | free start times `"HH:MM"[]` in the workspace zone — 404 while the page is off; 300 per IP per hour |
| `createPublicBookingAction` | public | `(slug, publicBookingSchema)`: `{ serviceId, date, time, name (2–80), email, phone? (required when the page says so), note? (≤1000), website (honeypot, must be empty) }` | `{ status: SCHEDULED\|CONFIRMED, service, when, email, confirmationNote, managePath }` — slot re-checked under the booking lock; 10 per IP per hour, 5 per email per workspace per day |
| `cancelPublicBookingAction` | public (manage token) | `(token, { reason? (≤500) })` | `{ status: "CANCELLED" }` — only SCHEDULED/CONFIRMED bookings that have not started; 20 per IP per hour |
| `confirmPublicBookingAction` | public (manage token) | token | `{ status: "CONFIRMED" }` — SCHEDULED → CONFIRMED before the start (already confirmed = no-op); emits `appointment.updated` (`source: "client"`); 20 per IP per hour |
| `saveBookingRemindersAction` | ADMIN (`settings.general`) | `bookingRemindersSchema` `{ enabled, hoursBefore 1–168, note? ≤500 }` | void — `settings_change` audit (`BookingReminders`) |
| `saveBookingPageAction` | ADMIN (`settings.general`) | `bookingPageSchema` (docs/02 §6g) | void — resources/members must belong to the workspace; `settings_change` audit |
| `importDealsAction` | MANAGER (`records.import`) | `dealImportChunkSchema`: `{ pipelineKey, mapping (title, value, stage, owner, expected_close, record_name/email/phone, custom.<deal field>), rows[≤250][], firstRow, mode: skip\|update\|create, dateFormat, createRecords (default true), tag? (on new records), dryRun }` | `{ results, counts }` with `counts.newRecords` — no events, activities or notifications; one `import` audit row (resourceType `Deal`) per real chunk |
| `updateNotificationPrefsAction` | STAFF | `(slug, { email?: { "<type>": boolean }, digest?: "daily"\|"weekly"\|"off" })` — unknown types rejected; parts left out are kept | `null` |
| `sendDigestNowAction` | STAFF | `slug` | `{ to, frequency, empty }` — emails the member's current digest now, even if empty; doesn't affect the schedule; 5 per hour |
| `createApiKeyAction` / `revokeApiKeyAction` | ADMIN (`settings.api`) | `{ name }` / id | `{ id, name, prefix, key }` (key shown once) / void |
| `updateGeneralSettingsAction` | ADMIN | `generalSettingsSchema` (name, timezone, currency, staffSeesAllRecords) | void |
| `renamePipelineAction` | ADMIN | `{ pipelineId, name }` | void |
| `upsertStageAction` | ADMIN | `stageInputSchema` (`id?`, pipelineId, name, color, probability, isWon/isLost) | `{ id, key, reclassified }` — key derived once, never changes; won ⇒ 100 %, lost ⇒ 0 %; changing outcome re-syncs deal status |
| `reorderStagesAction` | ADMIN | `{ pipelineId, ids }` | void |
| `deleteStageAction` | ADMIN | `{ id, moveDealsToStageId? }` (required when the stage has deals; ≥3 stages) | `{ movedDeals }` |
| `upsertCustomFieldAction` | ADMIN | `fieldDefinitionInputSchema` (type/target fixed after create) | `{ id, key }` |
| `archiveCustomFieldAction` / `reorderCustomFieldsAction` | ADMIN | `(id, archived)` / `{ target, ids }` | void |
| `updateTerminologyAction` | ADMIN | `Record<TermKey,{singular,plural}>` | void |
| `inviteMemberAction` | ADMIN | `{ email, role }` (admins cannot invite owners) | `{ id, email, role, token, expiresAt }` |
| `revokeInvitationAction` / `changeRoleAction` / `removeMemberAction` | ADMIN | id / `{ membershipId, role }` / id — last owner protected, no self-change | void |
| `acceptInvitationAction` | (authed) | `token` (must match the invited email; 7-day TTL) | `{ slug }` |
| `createWebhookAction` / `updateWebhookAction` | ADMIN | `webhookEndpointInputSchema` (≤10 endpoints) | `{ id, secret }` (secret shown once) / void |
| `setWebhookEnabledAction` / `deleteWebhookAction` | ADMIN | id (+ enabled) | void |
| `revealWebhookSecretAction` / `rotateWebhookSecretAction` | ADMIN | id (audited) | `{ secret }` |
| `sendTestWebhookAction` | ADMIN | `{ endpointId, event }` | `{ ok, status, durationMs, body, error, deliveryId }` |
| `redeliverWebhookAction` | ADMIN | `deliveryId` | void (new PENDING row, same event id) |
| `upsertAutomationAction` | ADMIN | `automationInputSchema` (≤50) | `{ id, key }` |
| `setAutomationEnabledAction` / `deleteAutomationAction` | ADMIN | id (+ enabled) | void |
| `nicheTemplateAction` | (authed) | niche key | blueprint JSON to start the Custom builder from |
| `clearDemoDataAction` | ADMIN | slug | counts of removed sample records — deletes `isDemo` records (cascade) |
| `deleteWorkspaceAction` | OWNER | `(slug, confirm)` — `confirm` must equal the slug | `{ purgeAfter }` — soft delete, purged after 30 days |

`createWorkspaceAction` also takes `customBlueprint` when `nicheKey` is `custom`; it is validated
server-side with `validateBlueprint`.

**Invite flow.** Admin creates a link (`/invite/<token>`), which is emailed to the invitee
(`Reply-To` = the inviter) and stays copyable on Members until it is accepted or expires. The public invite page shows the workspace and role;
signed-out visitors sign up or log in with `callbackUrl` back to the page; a signed-in user with a
different email sees a mismatch warning. Accepting creates the membership and opens the workspace.
Onboarding's optional **Team** step creates the same invitations right after the workspace exists,
then lands on Settings → Members.

**Cron routes** (`Authorization: Bearer $CRON_SECRET`, timing-safe compare; 401 otherwise, also
while the secret is still the `replace-me` placeholder):
`GET|POST /api/cron/digests` (every 15 min) → queue due digest emails (`{ digests: { sent, skippedEmpty, failed }, emails }`);
`GET|POST /api/cron/webhooks` (every minute) → queue `task.due` events (and their notifications),
then the webhook and email dispatchers (up to 8 batches each; `emails` in the response); `GET|POST /api/cron/daily` → mark SENT invoices past their due date OVERDUE (tenant
calendar), `date_field_due` automations, purge idempotency records older than 24 h, hard-delete
workspaces and records soft-deleted more than 30 days ago (`purged` in the response), housekeeping
(`housekeeping`: emails older than 30 days, read notifications older than 90 days, rate-limit buckets
older than a day), then a dispatch.

Internal (session-authenticated, not part of the public API): `GET /api/w/:slug/board` returns
the Kanban DTO for `?pipeline`, `?q`, `?owner=me`, `?f.<key>` — the board's TanStack Query refetch
source. 401 when signed out, 404 for non-members. Also session-authenticated:

| Route | Who | Returns |
| --- | --- | --- |
| `GET /api/w/:slug/export/:resource` | MANAGER+ | CSV stream; `resource` = `entities\|deals\|bookings\|tasks\|invoices\|quotes`, same query params as the page (`q`, `tag`, `owner`, `f.<key>`, `pipeline`, `status`, `view`, `assignee`, `from`/`to` for bookings). 403 for staff |
| `GET /api/w/:slug/search?q=` | STAFF+ | `{ query, hits: { type, id, title, subtitle, path }[] }` (≥ 2 chars, ≤ 5 per type) |
| `GET /api/w/:slug/blueprint` | ADMIN+ | `<slug>.nicheflow.json`; `X-NicheFlow-Omitted` lists KPIs/automations left out |
| `GET /api/w/:slug/data-export` | OWNER | full workspace JSON (`format: "nicheflow.workspace-export"`) |
| `GET /api/w/:slug/notifications?limit=` | STAFF+ | `{ unread, items: { id, type, title, body, path, read, createdAt }[], nextCursor }` for the signed-in member — the bell's source |

Public (no session): `GET /share/invoices/:token` — the invoice/quote page behind a share link
(404 for an unknown token, a deleted record or a deleted workspace; `noindex`, `no-referrer`);
quotes awaiting a reply show the accept/decline form. `GET /forgot-password` and
`GET /reset-password/:token` (`noindex`; an invalid or used link says so).
Session pages added in Phase 10: `/w/:slug/trash` (MANAGER+; `?type=entity|deal|booking`).
Phase 11: `/w/:slug/pipeline/import?pipeline=<key>` (MANAGER+, deal CSV import).
Phase 12: public `GET /book/:slug` (the booking page; 404 while off) and
`GET /book/:slug/manage/:token` (`noindex`, `no-referrer`; 404 for an unknown token) and, Phase 13, `GET /book/:slug/manage/:token/calendar.ics` (`text/calendar`, one VEVENT); session page
`/w/:slug/settings/booking-page` (ADMIN+).

Move semantics: same stage = reorder only (no activity/event). New stage = `STAGE_CHANGE` activity,
`stage_change` audit row, `stage.changed`, plus `deal.won` / `deal.lost` when entering an
`isWon` / `isLost` stage (status + `closedAt` set; moving back out reopens). The target column is
row-locked during the move; positions are fractional and the column is re-spaced when gaps run out.
Quick-add reuses a record whose phone matches ignoring spaces/dashes, and skips required custom
fields — such cards show "Needs details" until completed.

## 4. REST API v1

Route handlers in `src/app/api/v1/**` wrap `apiRoute()` (`src/server/api/http.ts`) and call
`RestService` (`src/server/services/rest.service.ts`), a thin adapter over the domain services.

| Method & path | Notes |
| --- | --- |
| `GET /me` | workspace (slug, name, niche, currency, timezone), member (id, role), key, terminology |
| `GET /pipelines` | pipelines with stage keys, probabilities, won/lost flags |
| `GET /entities` · `POST /entities` | list (see filters above) · create (`{ name, kind?, email?, phone?, tags?, ownerId?, customData }`, fires `entity.created`) |
| `GET /entities/:id` · `PATCH /entities/:id` | PATCH is partial: omitted fields keep their value, `customData` merges per key |
| `GET /deals` · `POST /deals` | items include `stage { id, key, name, color }`; filter `pipeline`, `stage` (keys), `status=OPEN\|WON\|LOST`, `entityId`, `owner=me`, `custom[...]`; create with `stageId` or `pipelineKey` + `stageKey` (default pipeline / first stage) |
| `GET /deals/:id` · `PATCH /deals/:id` | partial; `stageKey` moves the deal with the same activity/audit/events as a board move |
| `POST /activities` | `{ type: NOTE\|CALL\|EMAIL\|MEETING, body, entityId?, dealId? }` |
| `GET /bookings?from=&to=&entityId=` · `POST /bookings` | range ≤ 62 days (default next 7); create with `date`, `startTime`, `durationMinutes`, `resource?`, `assigneeId?` |
| `GET /bookings/:id` · `PATCH /bookings/:id` | partial (reschedule, `status`, notes…); conflicts re-checked |
| `GET /tasks` · `POST /tasks` | `status=open\|done`, `assignee=me\|<id>`, `entityId`, `dealId`; create with `dueDate`, optional `dueTime` |
| `GET /invoices` · `GET /invoices/:id` | read-only in v1; `kind`, `status`, `entityId`, `dealId`; same shape as the `invoice.paid` payload |

Not in v1 yet: DELETE endpoints, `/entities/lookup`, `/config` field definitions, invoice writes.

## 5. Outbound webhooks

### Event catalogue

| Event | Fired when | `data` contains |
| --- | --- | --- |
| `entity.created` | any entity created | `entity` |
| `entity.updated` | core or custom fields change | `entity`, `changes` |
| `lead.created` | entity with `source=lead`, or a deal created in the first stage of a sales pipeline | `entity`, `deal?` |
| `deal.created` | deal created | `deal`, `entity`, `stage` |
| `stage.changed` | deal moved to another stage | `deal`, `entity`, `fromStage`, `toStage`, `movedBy` |
| `deal.won` / `deal.lost` | moved into an `isWon` / `isLost` stage | `deal`, `entity`, `stage` |
| `appointment.scheduled` | booking created (label follows terminology in `meta.terms`); from the public booking page with `source: "booking_page"` | `booking`, `entity`, `deal`, `assignee` |
| `appointment.updated` | booking moved, edited or status changed (not to CANCELLED) | `booking`, `entity`, `deal`, `assignee`, `changes` |
| `appointment.cancelled` | status → CANCELLED, or booking deleted (`reason: "deleted"`), or the client cancelled from the manage link (`reason: "client_cancelled"`, `note`, `source: "booking_page"`) | same as above |
| `appointment.reminder_due` | cron, once per booking, when its client reminder is due (Settings → Booking page → Client reminders); sent whether or not the record has an email | `booking`, `entity`, `deal`, `assignee`, `reminder: { hoursBefore, emailed, manageUrl }` — webhooks only, not automations |
| `task.due` | once per due date (re-armed when it changes): timed tasks 1 h before, all-day tasks at 09:00 workspace time; every-minute cron; webhooks only (no automations) | `task` (`dueAt`, `allDay`, …), `assignee`, `entity`, `deal` |
| `invoice.paid` | invoice SENT/OVERDUE → PAID, by staff or paid online by the client | `invoice` (decimal-string amounts, `lineItems`), `entity`, `deal`; online payments add `payment: { id, provider: "stripe"\|"paypal", reference, source: "online" }` |
| `quote.accepted` / `quote.declined` | a quote is accepted/declined by the client on its share page or by staff | `invoice`, `entity` (incl. `ownerId`), `deal`, `response`: `{ source: "client", name, note, at }` or `{ source: "staff" }` |
| `date_field.due` (+ niche aliases `recall.due`, `service.due`, `follow_up.due`, `deadline.approaching`) | automation `date_field_due` fires | `entity` or `deal`, `field`, `dueDate` |

### Envelope
```json
{
  "id": "evt_clx9m2...",
  "type": "stage.changed",
  "createdAt": "2026-12-15T10:42:11.120Z",
  "apiVersion": "2026-12-01",
  "tenant": { "id": "ten_...", "slug": "smile-dental", "niche": "dental" },
  "meta": { "terms": { "entity": "Patient", "deal": "Treatment Plan", "booking": "Appointment" } },
  "data": {
    "deal": {
      "id": "dl_...", "title": "Implant – lower left", "value": "180000.00", "currency": "PKR",
      "customData": { "treatment_type": "Implant", "tooth_numbers": "36" }
    },
    "entity": { "id": "en_...", "name": "Ali Raza", "phone": "+923001234567", "email": null },
    "fromStage": { "key": "diagnosis_estimate", "name": "Diagnosis & Estimate" },
    "toStage":   { "key": "plan_accepted",      "name": "Plan Accepted" },
    "movedBy":   { "id": "usr_...", "name": "Bilal" }
  }
}
```

### Headers & signature
```
Content-Type: application/json
User-Agent: NicheFlow-Webhooks/1.0
X-NicheFlow-Event: stage.changed
X-NicheFlow-Delivery: whd_clx...          (unique per attempt series; dedupe on this)
X-NicheFlow-Timestamp: 1765795331
X-NicheFlow-Signature: v1=5f2b...e9       (hex HMAC-SHA256 of `${timestamp}.${rawBody}`)
```

**Verify in n8n (Code node):**
```js
const crypto = require('crypto');
const ts = $json.headers['x-nicheflow-timestamp'];
const sig = $json.headers['x-nicheflow-signature'].replace('v1=', '');
const expected = crypto.createHmac('sha256', $env.NICHEFLOW_SECRET)
  .update(`${ts}.${JSON.stringify($json.body)}`).digest('hex');   // enable "Raw body" for exact bytes
if (Math.abs(Date.now()/1000 - Number(ts)) > 300 ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new Error('Bad signature');
return $input.all();
```

### Delivery semantics
- At-least-once; receivers must dedupe on `X-NicheFlow-Delivery` / `id`.
- 10 s timeout; any non-2xx retried at 1 m, 5 m, 30 m, 2 h, 12 h (6 attempts total).
- An endpoint with 20 consecutive failures is auto-disabled; Settings → Webhooks shows it as paused
  with the reason. Re-enabling resets the counter. (Email notification is not built yet.)
- `X-NicheFlow-Delivery` is the delivery row id; a redelivery gets a new delivery id but keeps the
  envelope `id`, so dedupe on `id` to treat it as the same event.
- Ordering is best-effort per endpoint; use `createdAt` for ordering.

### Test payload button
`sendTestWebhookAction` sends a synthetic event of the chosen type built from the tenant's real
terminology and a sample record (`"test": true` in the envelope), signed with the real secret,
synchronously, and returns the response status/body to display inline.
