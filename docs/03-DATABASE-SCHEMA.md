# 03 — Database Schema & ERD

Source of truth: `prisma/schema.prisma`. This document explains the design.

## 1. ERD

```mermaid
erDiagram
  User ||--o{ Membership : has
  User ||--o{ Account : "oauth"
  Tenant ||--o{ Membership : has
  Tenant ||--o{ Invitation : has
  Tenant ||--o{ Pipeline : has
  Pipeline ||--o{ PipelineStage : has
  Tenant ||--o{ CustomFieldDefinition : defines
  Tenant ||--o{ KpiDefinition : defines
  Tenant ||--o{ Automation : defines
  Tenant ||--o{ Entity : owns
  Entity ||--o{ Deal : has
  PipelineStage ||--o{ Deal : contains
  Entity ||--o{ Booking : has
  Deal |o--o{ Booking : "optional"
  Entity ||--o{ Activity : timeline
  Deal |o--o{ Activity : timeline
  Entity |o--o{ Task : has
  Deal |o--o{ Task : has
  Entity ||--o{ Invoice : billed
  Deal |o--o{ Invoice : "quote/invoice"
  Tenant ||--o{ WebhookEndpoint : has
  WebhookEndpoint ||--o{ WebhookDelivery : logs
  Tenant ||--o{ ApiKey : has
  Tenant ||--o{ AuditLog : records
```

## 2. Tables

Conventions: `id` = `cuid()` text; `createdAt`/`updatedAt` on everything; tables mapped to
`snake_case` plural; all tenant tables have `tenant_id` + `ON DELETE CASCADE` from `tenants`.

### Identity & tenancy
| Model             | Key columns                                                                                       | Notes |
| ----------------- | ------------------------------------------------------------------------------------------------- | ----- |
| `User`            | email (unique), name, passwordHash?, image, emailVerified, sessionVersion Int (default 0; stamped into the JWT, bumped on password reset/change and "sign out everywhere"), totpSecretEnc? (AES-GCM; set while setting up and while on), totpEnabledAt?, totpLastStep? (last accepted 30 s step, no replays) | Global, not tenant-scoped |
| `RecoveryCode` | userId (cascade), codeHash (SHA-256 of the normalised code), usedAt?, createdAt — unique(userId, codeHash) | Global. 10 per user, replaced as a set, consumed once |
| `EmailVerificationToken` | userId (cascade), tokenHash (unique), expiresAt (48 h), usedAt?, createdAt — index(userId), index(expiresAt) | Global. One live link per user; using it sets `User.emailVerified`; purged by the daily cron |
| `PasswordResetToken` | userId (cascade), tokenHash (unique, SHA-256), expiresAt (60 min), usedAt?, createdAt — index(userId), index(expiresAt) | Global. Issuing a new token deletes the user's unused ones; consumed once (`updateMany … usedAt: null`); purged by the daily cron a day after expiry |
| `Account` / `Session` / `VerificationToken` | Auth.js adapter tables                                                  | |
| `Tenant`          | name, slug (unique), nicheKey, nicheVersion, terminology JSONB, customBlueprint JSONB?, currency, timezone, country, settings JSONB (`staffSeesAllRecords`, `bookingResources[]`, `bookingPage` — the public booking page config, see docs/02 §6g; `bookingReminders` — client reminder config, §6h), plan (default `free`; `free`/`pro`/`business`), planUntil? (indexed; end of trial or paid period, past = behaves as Free), planTrial, planNote?, planNoticeKey? (last plan email sent, docs/02 §6k), paymentConfig JSONB? (workspace's own Stripe/PayPal keys, secrets AES-GCM-encrypted; never exported, docs/02 §6m), deletedAt | The "workspace" |
| `Membership`      | tenantId, userId, role (`OWNER/ADMIN/MANAGER/STAFF`), notificationPrefs JSONB `{ email: { "<type>": false }, digest: "daily"\|"weekly"\|"off" }` (default `{}` = all on, daily digest), digestSentKey? (last digest period sent: `d:<date>` / `w:<monday>`, workspace-local; claimed with a conditional update so each goes once) — unique(tenantId,userId) | |
| `Invitation`      | tenantId, email, role, tokenHash (unique), tokenEnc?, invitedById, expiresAt, acceptedAt           | Token looked up by SHA-256 hash; `tokenEnc` (AES-GCM) lets admins copy the link again until accepted, then cleared |
| `ApiKey`          | tenantId, membershipId (creator; cascade on removal), name, prefix (first 12 chars), keyHash SHA-256 (unique), lastUsedAt, revokedAt | REST API v1; acts with the creator's current role |
| `ApiIdempotencyKey` | tenantId, apiKeyId, key — unique(apiKeyId,key), requestHash, statusCode? (null while in flight), response JSONB?, createdAt — index(tenantId,createdAt) | `Idempotency-Key` replay for 24 h, purged by the daily cron |

### Niche configuration (materialised from blueprint)
| Model                   | Key columns                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| `Pipeline`              | tenantId, key, name, position, isDefault — unique(tenantId,key)                                               |
| `PipelineStage`         | tenantId, pipelineId, key, name, color, probability (0–100), position, isWon, isLost — unique(pipelineId,key) |
| `CustomFieldDefinition` | tenantId, target (`ENTITY/DEAL/BOOKING`), key, label, type, options JSONB, validation JSONB, required, section, position, showOnCard, filterable, isSystem, archivedAt — unique(tenantId,target,key) |
| `KpiDefinition`         | tenantId, key, label, metric JSONB (DSL), format, position, size — unique(tenantId,key)                       |
| `Automation`            | tenantId, key, name, trigger JSONB, action JSONB, enabled — unique(tenantId,key)                              |

### CRM records
| Model      | Key columns |
| ---------- | ----------- |
| `Entity`   | tenantId, kind (`PERSON/ORGANIZATION`), name, email, phone, ownerId?, tags text[], source, isDemo (sample record from onboarding; index(tenantId,isDemo)), customData JSONB, deletedAt |
| `Deal`     | tenantId, pipelineId, stageId, entityId, title, value Decimal(14,2), status (`OPEN/WON/LOST`), position float, ownerId?, expectedCloseAt, closedAt, customData JSONB, deletedAt |
| `Booking`  | tenantId, entityId, dealId?, title, startsAt, endsAt, resource, status (`SCHEDULED/CONFIRMED/COMPLETED/CANCELLED/NO_SHOW`), assigneeId?, customData JSONB, source? (`null` = staff/API, `"booking_page"`, `"import"` = CSV import, docs/02 §6l), manageTokenHash? (unique; SHA-256 of the client's manage link token), manageTokenEnc? (AES-GCM copy so reminders resend the same link), reminderSentAt? (client reminder claimed/sent; cleared when the booking moves; index (reminderSentAt, startsAt)), deletedAt |
| `Activity` | tenantId, type (`NOTE/CALL/EMAIL/MEETING/STAGE_CHANGE/SYSTEM`), entityId?, dealId?, authorId?, body, meta JSONB, occurredAt |
| `Task`     | tenantId, title, description, dueAt, dueAllDay (all-day dates stored at 12:00 UTC of the calendar date), dueNotifiedAt (set when `task.due` was queued; cleared when `dueAt` changes), completedAt, priority, assigneeId?, entityId?, dealId? |
| `Invoice`  | tenantId, kind (`QUOTE/INVOICE`), number — unique(tenantId,kind,number), entityId, dealId?, status (`DRAFT/SENT/ACCEPTED/DECLINED/PAID/VOID/OVERDUE`; DECLINED is quote-only), currency (copied from the tenant at creation), lineItems JSONB `[{description, quantity, unitPrice}]`, taxRate Decimal(5,2), subtotal, tax, total Decimal (computed in integer cents), issuedAt, dueAt, sentAt, paidAt, notes, sourceQuoteId? (a quote converts once — checked by the service under the numbering lock), shareTokenHash? (unique, SHA-256 of the public link token), shareTokenEnc? (AES-GCM copy to show the link again), viewedAt? (first view of the share page), respondedAt? / respondedName? / responseNote? (client's accept/decline on the share page) | Numbers `INV-1001` / `Q-1001`, allocated under a per-tenant+kind advisory lock |

### Integration & audit
| Model             | Key columns |
| ----------------- | ----------- |
| `WebhookEndpoint` | tenantId, url, description, events text[], secretEnc, enabled, lastSuccessAt, failureCount, disabledReason? |
| `WebhookDelivery` | tenantId, endpointId, event, eventId, payload JSONB, status (`PENDING/SUCCEEDED/FAILED`), attempt, nextAttemptAt, responseStatus, responseBody (truncated 2 KB), durationMs |
| `AutomationRun`   | tenantId, automationId, subjectType, subjectId, firedOn (`YYYY-MM-DD`, tenant zone), createdAt — unique(automationId,subjectId,firedOn) | Idempotency for daily `date_field_due` runs |
| `EmailMessage`    | tenantId? (null for account mail: `password.reset`, `password.changed`), kind (`invite`, `invoice.sent`, `digest.daily`, `digest.weekly`, or the notification type such as `task.assigned`), to, replyTo?, subject, html, text, status (`PENDING/SENT/FAILED`), attempt, nextAttemptAt, sentAt?, lastError?, providerId? — index(status,nextAttemptAt), index(tenantId,createdAt desc) | Email outbox; purged after 30 days |
| `Notification`    | tenantId, membershipId (cascade), type, title, body?, path?, readAt?, createdAt — index(tenantId,membershipId,createdAt desc), index(tenantId,membershipId,readAt) | In-app bell; read rows purged after 90 days |
| `RateLimitBucket` | key (PK, e.g. `login:<email>`, `login-ip:<ip>`, `api:<keyId>`), windowStart, count — index(windowStart) | Not tenant data; buckets older than a day are purged |
| `Payment`         | tenantId, purpose (`PLAN/INVOICE`), provider (`STRIPE/PAYPAL`), providerRef? (checkout session / order id) — unique(provider,providerRef), status (`PENDING/PAID/FAILED/EXPIRED`), amount Decimal(14,2), currency, invoiceId?, plan?, months?, membershipId? (who paid for a plan), captureRef?, payerEmail?, note?, paidAt?, createdAt — index(tenantId,createdAt), index(tenantId,invoiceId), index(status,createdAt) | Online payments (docs/02 §6m). `findById`/`findByRef` are the documented unscoped lookups for return URLs and webhooks |
| `AuditLog`        | tenantId, actorId? (null for client actions on the share page), action, resourceType, resourceId, changes JSONB, ip, userAgent, createdAt |

## 3. Indexing strategy

Every tenant table leads its indexes with `tenantId`, because every query filters by it.

| Index | Purpose |
| ----- | ------- |
| `entities (tenant_id, deleted_at, created_at DESC)` | Default list view |
| `entities (tenant_id, email)`, `(tenant_id, phone)` | Dedup / lookup |
| `entities USING GIN (custom_data jsonb_path_ops)` | Custom field filters (`@>`) |
| `entities` trigram on `name` (`pg_trgm`, V2) | Fuzzy search |
| `deals (tenant_id, pipeline_id, stage_id, position)` | Kanban columns ordered |
| `deals (tenant_id, status, closed_at)` | Won/lost KPIs |
| `deals USING GIN (custom_data jsonb_path_ops)` | Board filters |
| `bookings (tenant_id, starts_at)`, `(tenant_id, assignee_id, starts_at)` | Calendar |
| `activities (tenant_id, entity_id, occurred_at DESC)`, `(tenant_id, deal_id, occurred_at DESC)` | Timeline |
| `tasks (tenant_id, assignee_id, completed_at, due_at)` | My tasks |
| `webhook_deliveries (status, next_attempt_at)` | Dispatcher poll |
| `audit_logs (tenant_id, resource_type, resource_id, created_at DESC)` | Record history |

GIN indexes are created in a raw SQL migration (Prisma supports `@@index(..., type: Gin)` too;
we declare them in the schema).

## 4. JSONB custom-field storage pattern

```json
// entities.custom_data for a dental patient
{
  "date_of_birth": "1988-04-12",
  "insurance_provider": "Jubilee",
  "last_visit_date": "2026-09-02",
  "next_recall_date": "2027-03-02",
  "medical_alerts": ["Penicillin allergy"]
}
```

Rules:
1. Keys must exist in `CustomFieldDefinition` for that tenant + target; writes are validated by a
   Zod schema built from the definitions (unknown keys stripped).
2. Values are JSON-native: dates as ISO strings (`YYYY-MM-DD` / full ISO for datetime), currency
   as numbers with 2 decimals, multiselect as string arrays.
3. Equality/containment filters use `custom_data @> '{"key":"value"}'` (GIN). Range filters
   (dates, numbers) use `(custom_data->>'key')::date` expressions — add an expression index for
   hot fields (e.g. `next_recall_date`) per niche if needed.
4. Renaming a field label is free; changing its `key` is forbidden. Changing type is allowed
   only between compatible types (text→textarea, number→currency) or via a migration job.
5. Archived definitions keep data; it's hidden from forms but still exported.

## 5. Soft deletes

`Entity`, `Deal`, `Booking`, `Tenant` carry `deletedAt`. Repositories add `deletedAt: null` by
default. Deleted records appear in **Trash** (`/w/:slug/trash`, MANAGER+) where they can be
restored or (ADMIN+) deleted forever; `/api/cron/daily` hard-deletes rows soft-deleted more than
30 days ago. A soft-deleted `Tenant` (owner deleted the workspace) is unreachable at once
and purged with all its data, via cascades, after the same 30 days. Operational tables are pruned
by the same cron: `email_messages` after 30 days, read `notifications` after 90 days,
`rate_limit_buckets` and used/expired `password_reset_tokens` and `email_verification_tokens` after a day. Unique constraints that must ignore deleted rows use partial indexes (V2).

## 6. Audit logging

`AuditService.record(tx, ctx, { action, resourceType, resourceId, changes })` is called inside
the same transaction as the write. `changes` stores a shallow diff `{ field: [before, after] }`
with secrets redacted. Actions: `create`, `update`, `delete`, `restore`, `purge`, `stage_change`,
`role_change`, `settings_change`, `webhook_secret_rotate`. Audit rows are append-only (no update
or delete paths in the repository).

## 7. Migrations

- `prisma migrate dev` locally, `prisma migrate deploy` in CI/CD.
- Never edit an applied migration; add a new one.
- Destructive changes follow expand → migrate data → contract across two releases.
