# 01 — Product Requirements Document

**Product:** NicheFlow CRM · **Status:** Draft v1.0 · **Date:** 2026-12-15

## 1. Problem

Small and mid-size service businesses use generic CRMs (built around "Leads" and "Deals") that
don't speak their language. A dental clinic thinks in *patients, treatment plans and recalls*; a
garage in *vehicles, job cards and mileage*; an accounting firm in *entities, tax years and filing
deadlines*. Today they either over-customise a horizontal CRM (expensive, fragile) or buy a
vertical tool per niche (siloed, rarely good at pipeline + automation).

## 2. Solution

One CRM engine, many **Niche Blueprints**. A workspace picks its industry in onboarding and the
whole product — navigation, labels, pipeline stages, form fields, dashboards, and automations —
adapts. Everything remains editable, and a **Custom Niche Builder** covers any business we have not
pre-built.

## 3. Goals & non-goals

| Goals (MVP)                                                        | Non-goals (MVP)                         |
| ------------------------------------------------------------------ | --------------------------------------- |
| Workspace live with niche config in < 3 minutes from signup        | Full EHR / practice management          |
| Kanban + list with niche fields, filters, and optimistic drag/drop | Accounting ledger / tax filing          |
| Niche-adaptive dashboard with 4–6 relevant KPIs                    | Native mobile apps                      |
| Outbound signed webhooks usable from n8n / Make / Zapier           | Built-in WhatsApp/SMS sending (via n8n) |
| Strict tenant isolation + 4-level RBAC                             | SSO/SAML, SCIM                          |

**Success metrics:** activation (first 5 records created) ≥ 60% within day 1; week-4 retention
≥ 40%; ≥ 30% of paid workspaces configure at least one webhook.

## 4. Personas

| Persona                         | Niche examples                 | Needs                                                          |
| ------------------------------- | ------------------------------ | -------------------------------------------------------------- |
| **Clinic Owner "Dr. Ayesha"**   | Dental, Medical                | Fill chairs, recall patients on time, see treatment revenue    |
| **Front-desk "Bilal"** (Staff)  | Dental, Medical, Garage        | Book fast, find a record in 2 seconds, log calls               |
| **Workshop Manager "Tom"**      | Garage                         | Track job cards through bays, parts, service-due reminders     |
| **Agency Founder "Sara"**       | Software house                 | Pipeline value, proposal win rate, retainer MRR                |
| **Ops/Compliance Lead "Omar"**  | Fintech                        | KYB queue, compliance tier, SLA on onboarding                  |
| **Practice Partner "Hina"**     | Accounting/Tax                 | Deadlines per entity, document checklist, filing status        |
| **E-com CX Lead "Leo"**         | E-commerce                     | VIP list, wholesale leads, RMA queue, LTV                      |
| **Automation Builder "Zain"**   | Any (often agency / power user)| Reliable webhooks + test payloads to wire n8n/WhatsApp         |

## 5. RBAC

| Capability                                   | Owner | Admin | Manager | Staff |
| -------------------------------------------- | :---: | :---: | :-----: | :---: |
| View records, dashboard                      |   ✓   |   ✓   |    ✓    |   ✓   |
| Create/edit records, notes, tasks, bookings  |   ✓   |   ✓   |    ✓    |   ✓   |
| Delete records (soft)                        |   ✓   |   ✓   |    ✓    |       |
| Reassign records, see all users' records     |   ✓   |   ✓   |    ✓    | own¹  |
| Export CSV                                   |   ✓   |   ✓   |    ✓    |       |
| Edit pipelines, stages, custom fields, terms |   ✓   |   ✓   |         |       |
| Manage webhooks & API keys                   |   ✓   |   ✓   |         |       |
| Invite / remove members, change roles²       |   ✓   |   ✓   |         |       |
| Billing, delete workspace, transfer owner    |   ✓   |       |         |       |

¹ Configurable per workspace (`staffSeesAllRecords`, default `true`).
² Admins cannot promote to Owner or modify Owners.

## 6. Onboarding flow

1. **Sign up** — email/password or Google.
2. **Name workspace** — name → auto slug (editable), country, currency, timezone (pre-filled from browser).
3. **Pick a niche** — grid of Niche Cards (icon, name, 1-line description, preview of terms
   "Patients · Treatment Plans · Appointments"). Option "Custom" opens the Custom Niche Builder.
4. **Preview & tweak** — shows stages and top fields; toggle "Load sample demo data" (default on).
5. **Provision** — single DB transaction seeds terminology, pipelines, stages, field defs, KPI
   defs, automations, and optional demo records. Idempotent on retry.
6. **Invite team** (skippable) — emails + roles.
7. Land on dashboard with a 4-step checklist (add record, move a card, add a field, connect webhook).

### Custom Niche Builder
Step-by-step: (a) start from blank or clone an existing niche, (b) rename terminology,
(c) define stages (reorder with up/down, mark won/lost), (d) add fields (type, required, options),
(e) pick KPIs from a catalogue. Saved as a `CUSTOM` blueprint on the tenant; can be exported as
JSON and re-imported to another workspace. *(Built in Phase 8: the builder replaces the preview
step for "Custom"; any workspace can download its config from Settings → General.)*

Dental and medical workspaces show a notice on the dashboard and record form: NicheFlow is a CRM,
not a certified EHR/EMR — clinical notes belong in the practice's clinical system.

## 7. User stories (MVP)

**Onboarding**
- As an owner, I pick "Auto Garage" and immediately see *Vehicles* and *Job Cards* in the sidebar.
- As an owner, I can start with demo data and clear it with one click later.

**Records & pipeline**
- As staff, I quick-add a card in any column with just name + phone.
- As a manager, I drag a card between stages and the total value per column updates instantly;
  if the server rejects it, the card snaps back with a toast.
- As staff, I filter the board by a niche field (e.g. *Insurance Provider = Jubilee*).
- As staff, I open a record in a slide-over and see core info, niche fields, timeline, tasks,
  bookings and quotes/invoices without leaving the board.
- As staff, I log a note/call and it appears on the timeline with author and timestamp.

**Bookings & tasks**
- As front-desk, I schedule an appointment/bay slot linked to a record and an assignee.
- As staff, I see "My tasks due today" on the dashboard.

**Dashboard**
- As an owner, I see KPIs relevant to my niche (e.g. Recall Rate for dental, Retainer MRR for
  agencies) and a pipeline-by-stage chart and a 30-day trend.

**Settings**
- As an admin, I rename stages, add stages, set probability, and reorder.
- As an admin, I add a custom field (text, number, select, date, boolean, currency…).
- As an admin, I rename terminology ("Patients" → "Clients").
- As an admin, I invite users with a role.
- As an admin, I add a webhook URL, pick events, copy the signing secret, and send a test payload.
- As an admin, I connect my Stripe and/or PayPal account so clients can pay invoices online.
- As an owner, I pay for my plan (1 or 12 months) by card or PayPal.

## 8. Core modules

| Module                    | MVP                                                         | V2                                                   |
| ------------------------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| Auth & workspaces         | Credentials + Google, switcher, invites, password reset by email (ends other sessions) | SSO/SAML, 2FA enforcement, SCIM                      |
| Niche engine              | 9 blueprints + Custom builder, terminology, fields, KPIs    | Blueprint marketplace, versioned upgrades            |
| Entities (contacts)       | CRUD, custom fields, tags, owner, search; Trash with 30-day restore | Dedup/merge, relationships graph                     |
| Deals / Jobs              | Multi-pipeline Kanban + list, optimistic DnD, filters       | Weighted forecasting, SLA timers per stage           |
| Bookings                  | Create/list/calendar (week), resource (chair/bay) label; public booking page (services, hours, client cancel link); client email reminders with confirm/cancel and .ics (SMS/WhatsApp via the `appointment.reminder_due` webhook) | 2-way Google Calendar sync, deposits, built-in SMS |
| Activities & tasks        | Notes, calls, emails (logged), stage changes, tasks         | Email inbox sync, call recording                     |
| Quotes & invoices         | Simple line items, status, mark paid (`invoice.paid`), email to client + public share link; clients accept/decline quotes on that link; clients pay online by card (Stripe) or PayPal with the workspace's own account | Partial payments, PDF templates, tax rules, e-signature |
| Dashboard                 | Niche KPIs, pipeline chart, trend, my tasks                 | Custom report builder                                |
| Automations               | Outbound webhooks (HMAC), test payload, delivery log, retry | Native rule builder (if X then Y), WhatsApp templates|
| Notifications             | In-app bell + per-member email for assignments and due tasks; daily/weekly digest emails | Push, Slack                                          |
| Import/export             | CSV export; CSV import of records and of deals (into a pipeline, linking or creating records) with field mapping and duplicate handling | Import of bookings, scheduled imports                |
| Billing                   | —                                                           | Stripe subscriptions, plan feature gates, white-label|

## 9. Non-functional requirements

- **Security:** tenant isolation enforced in the repository layer; OWASP ASVS L2 for auth;
  bcrypt (cost 12) passwords; webhook secrets stored encrypted.
- **Performance:** p95 < 300 ms for board load with 500 cards; dashboard < 500 ms (cached).
- **Availability:** 99.5% MVP target.
- **Privacy:** medical niches display a notice that NicheFlow is not a certified EHR; no PHI is
  required by default fields; data export & deletion per workspace (GDPR).
- **Accessibility:** WCAG 2.1 AA; Kanban has keyboard move (space to lift, arrows, space to drop).
- **i18n-ready:** terminology layer is the base for future locale translation.

## 10. Go to market (Phase 15)

- **Public site** (`src/app/(marketing)`): landing page (hero, "Same CRM. Your words." industry
  switcher, features, steps, the 10 setups, trust, pricing, FAQ), `/pricing` (plan cards, comparison
  table, billing FAQ), `/terms`, `/privacy`. Header and footer on all of them; sign-up links to the
  legal pages, and the public booking form links to the Privacy Policy.
- **Plans** (`src/config/plans.ts`, per workspace per month, USD): Free $0 (2 members, 500 records,
  100 bookings/month), Pro $29 (10 / 10,000 / 2,000; reminders, API, webhooks), Business $79
  (50 / 100,000 / 20,000; priority support). Every plan has every niche setup and the custom niche
  builder. New workspaces get a 14-day Pro trial. Billing is manual (invoice, bank transfer) until a
  payment provider is added: the operator records payment at `/admin` (Phase 17, docs/02 §6k).
- **Legal pages** are a starting point written to match the product (essential cookies only,
  30-day deletion, processors). They are not legal advice and must be reviewed before launch.
- SEO: per-page metadata and canonical URLs, Open Graph/Twitter card (`opengraph-image.tsx`),
  `sitemap.xml` with the public pages.
