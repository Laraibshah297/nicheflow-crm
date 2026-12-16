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
- Base: `/api/v1`. JSON only. `Authorization: Bearer nf_live_<32 chars>`. Key → tenant (the key
  determines the tenant; no tenant id in the URL).
- Errors: RFC 7807-style `{ "type", "title", "status", "detail", "errors": { field: [msg] } }`.
- Idempotency: `Idempotency-Key` header on POST (stored 24 h, replays the first response).
- Rate limit: 600 req/min per key → `429` with `Retry-After`.
- Timestamps ISO 8601 UTC; money as decimal strings (`"1250.00"`).

### Pagination, filtering, sorting
Cursor pagination (stable under inserts):
```
GET /api/v1/entities?limit=50&cursor=eyJpZCI6...&sort=-createdAt
  &q=ali                       # name/email/phone search
  &tags=vip,wholesale
  &ownerId=usr_123
  &custom[insurance_provider]=Jubilee
  &custom[next_recall_date][lte]=2027-01-31
→ { "data": [...], "pageInfo": { "nextCursor": "…", "hasMore": true } }
```
`custom[...]` keys are validated against the tenant's `filterable` field definitions;
operators: `eq` (default), `in`, `gte`, `lte`, `contains`. Max `limit` 100.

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
| `createBookingAction` | STAFF | `bookingInputSchema` | `Booking` |
| `logActivityAction` | STAFF | `{ type, body, entityId?, dealId? }` | `Activity` |
| `createTaskAction` / `completeTaskAction` | STAFF | `{ title, dueAt?, assigneeId?, entityId?, dealId? }` | `Task` |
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

**Invite flow.** Admin creates a link (`/invite/<token>`), shown on Members and copyable until it is
accepted or expires (no email sending yet). The public invite page shows the workspace and role;
signed-out visitors sign up or log in with `callbackUrl` back to the page; a signed-in user with a
different email sees a mismatch warning. Accepting creates the membership and opens the workspace.
Onboarding's optional **Team** step creates the same invitations right after the workspace exists,
then lands on Settings → Members.

**Cron routes** (`Authorization: Bearer $CRON_SECRET`, timing-safe compare; 401 otherwise, also
while the secret is still the `replace-me` placeholder):
`GET|POST /api/cron/webhooks` → dispatcher (up to 8 batches); `GET|POST /api/cron/daily` →
`date_field_due` automations, then a dispatch.

Internal (session-authenticated, not part of the public API): `GET /api/w/:slug/board` returns
the Kanban DTO for `?pipeline`, `?q`, `?owner=me`, `?f.<key>` — the board's TanStack Query refetch
source. 401 when signed out, 404 for non-members.

Move semantics: same stage = reorder only (no activity/event). New stage = `STAGE_CHANGE` activity,
`stage_change` audit row, `stage.changed`, plus `deal.won` / `deal.lost` when entering an
`isWon` / `isLost` stage (status + `closedAt` set; moving back out reopens). The target column is
row-locked during the move; positions are fractional and the column is re-spaced when gaps run out.
Quick-add reuses a record whose phone matches ignoring spaces/dashes, and skips required custom
fields — such cards show "Needs details" until completed.

## 4. REST API v1

| Method & path | Scope | Notes |
| --- | --- | --- |
| `GET /entities` · `POST /entities` | read / write | list/filter; create (fires `entity.created` + `lead.created` when `source=lead`) |
| `GET/PATCH/DELETE /entities/:id` | read / write | PATCH merges `customData` |
| `GET /entities/lookup?phone=&email=` | read | exact match — used by WhatsApp bots |
| `GET /deals` · `POST /deals` | read / write | filter `pipelineKey`, `stageKey`, `status`, `custom[...]` |
| `PATCH /deals/:id` · `POST /deals/:id/move` | write | move body `{ stageKey }` (keys are friendlier for no-code tools) |
| `GET /bookings?from=&to=` · `POST /bookings` | read / write | |
| `POST /activities` | write | log "WhatsApp sent", call outcomes, etc. |
| `POST /tasks` · `PATCH /tasks/:id` | write | |
| `GET /config` | read | terminology, pipelines+stages, field definitions — lets n8n build dynamic forms |
| `GET /webhooks/events` | read | event catalogue + sample payloads |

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
| `appointment.scheduled` | *(not emitted yet — bookings module)* booking created (label follows terminology in `meta.terms`) | `booking`, `entity`, `assignee` |
| `appointment.updated` / `appointment.cancelled` | booking changed / cancelled | `booking`, `changes` |
| `task.due` | task due within 1 h (cron) — *not emitted yet* | `task` |
| `invoice.paid` | invoice status → PAID — *not emitted yet* | `invoice`, `entity` |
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
