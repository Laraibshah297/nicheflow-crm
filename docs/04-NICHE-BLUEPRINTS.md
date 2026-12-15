# 04 — Niche Blueprints

Canonical, typed source: `src/config/niches/*.ts` (registry in `index.ts`, type in
`src/types/blueprint.ts`). This document is the human-readable spec; when they disagree, fix
whichever is wrong and keep both in sync.

## 0. Shared shape

**Terminology keys** (each has `singular` + `plural`):
`entity` (the person/org), `deal` (the unit of work in a pipeline), `booking` (time slot),
`resource` (what a booking occupies), `task`, `quote`, `invoice`, `pipeline`.

**Field types:** `text, textarea, number, currency, date, datetime, boolean, select,
multiselect, email, phone, url`. Targets: `ENTITY`, `DEAL`, `BOOKING`.
Flags: `required`, `showOnCard` (Kanban card chip), `filterable` (board/list filter).

**KPI DSL:** `count | sum | avg | ratio` over `entity | deal | booking | task | invoice` with
filters: `status (open/won/lost)`, `stageKeys`, `period (7d/30d/90d/mtd/ytd/next_7d/next_30d)`,
`custom` (field comparisons incl. `due_within_days`, `overdue`). Formats: `number, currency,
percent, days`.

**Automation:** `trigger` = event (`entity.created`, `deal.created`, `stage.changed`,
`booking.created`, `invoice.paid`) with optional `stageKey` filter, or `date_field_due` with
`{ target, fieldKey, offsetDays }`; `action` = `emit_webhook { event }` or
`create_task { title, dueInDays }`.

Legend in tables below: **R** required · **C** shown on card · **F** filterable.

---

## 1. Dental Clinic — `dental`

| Term | Singular / Plural |
| --- | --- |
| entity | Patient / Patients |
| deal | Treatment Plan / Treatment Plans |
| booking | Appointment / Appointments |
| resource | Chair / Chairs |
| quote / invoice | Estimate / Bill |
| pipeline | Treatment Pipeline |

**Pipeline "Treatment Pipeline"**: New Enquiry (10%) → Consultation Booked (25) → Diagnosis &
Estimate (40) → Plan Accepted (70) → In Treatment (85) → Completed ✅ (100) · Declined ❌ (0)

**Pipeline "Recall"**: Recall Due → Contacted → Booked → Seen ✅ · Unreachable ❌

| Target | Key | Label | Type | Flags / options |
| --- | --- | --- | --- | --- |
| ENTITY | date_of_birth | Date of Birth | date | |
| ENTITY | gender | Gender | select | Female, Male, Other, Prefer not to say |
| ENTITY | insurance_provider | Insurance Provider | select | F · None, Jubilee, State Life, Adamjee, Allianz, Other |
| ENTITY | insurance_policy_no | Policy Number | text | |
| ENTITY | medical_alerts | Medical Alerts | multiselect | C · Penicillin allergy, Latex allergy, Diabetes, Hypertension, Blood thinners, Pregnancy, Heart condition |
| ENTITY | last_visit_date | Last Visit | date | |
| ENTITY | next_recall_date | Next Recall | date | C F |
| ENTITY | recall_interval_months | Recall Interval (months) | number | min 1 max 24 |
| ENTITY | referral_source | Referral Source | select | F · Walk-in, Google, Instagram, Referral, Insurance |
| DEAL | treatment_type | Treatment Type | select | R C F · Scaling & Polishing, Filling, Root Canal, Crown, Bridge, Implant, Extraction, Orthodontics, Whitening, Veneers, Dentures |
| DEAL | tooth_numbers | Tooth Numbers (FDI) | text | C · pattern `^[1-8][1-8](,\s*[1-8][1-8])*$` |
| DEAL | sessions_required | Sessions Required | number | min 1 |
| DEAL | sessions_completed | Sessions Completed | number | min 0 |
| DEAL | dentist | Treating Dentist | text | F |
| DEAL | insurance_covered | Insurance Covered | boolean | |
| BOOKING | procedure | Procedure | text | |
| BOOKING | duration_minutes | Duration (min) | number | |

**Resources:** Chair 1, Chair 2, Chair 3, Hygienist Room.

**KPIs:** Appointments (next 7d) · Active Treatment Plans · Treatment Revenue (MTD, won value) ·
Recall Rate (patients with `next_recall_date` set and not overdue ÷ all patients) ·
Recalls Overdue · Plan Acceptance Rate (won ÷ won+lost).

**Automations:** recall due in 14 days → webhook `recall.due`; appointment created → webhook
`appointment.scheduled`; stage → Completed → create task "Set next recall date" (+1d).

## 2. Doctors & Medical Clinics — `medical`

Terms: Patient(s) · Consultation(s) · Appointment(s) · Room(s) · Estimate/Invoice · Care Pipeline.

**Pipeline "Care Pipeline"**: New Patient (10) → Consultation Scheduled (25) → Consulted (50) →
Tests Ordered (60) → Results Reviewed (75) → Follow-up Scheduled (85) → Episode Closed ✅ (100) ·
Lost to Follow-up ❌ (0)

| Target | Key | Label | Type | Flags / options |
| --- | --- | --- | --- | --- |
| ENTITY | date_of_birth | Date of Birth | date | |
| ENTITY | gender | Gender | select | Female, Male, Other |
| ENTITY | blood_group | Blood Group | select | A+, A-, B+, B-, AB+, AB-, O+, O- |
| ENTITY | allergies | Allergies | multiselect | C · None known, Penicillin, Sulfa, NSAIDs, Latex, Food |
| ENTITY | chronic_conditions | Chronic Conditions | multiselect | F · Diabetes, Hypertension, Asthma, Thyroid, Cardiac, CKD |
| ENTITY | emergency_contact | Emergency Contact | phone | |
| ENTITY | insurance_panel | Insurance / Panel | select | F · Self-pay, Corporate panel, Insurance |
| DEAL | specialty | Specialty | select | R C F · General Practice, Pediatrics, Cardiology, Dermatology, Gynecology, ENT, Orthopedics, Endocrinology |
| DEAL | chief_complaint | Chief Complaint | textarea | |
| DEAL | consulting_doctor | Consulting Doctor | text | C F |
| DEAL | lab_tests_ordered | Lab Tests Ordered | multiselect | CBC, LFT, RFT, HbA1c, Lipid Profile, Thyroid Panel, X-Ray, Ultrasound, ECG |
| DEAL | lab_report_status | Lab Report Status | select | C F · Not ordered, Pending, Received, Reviewed |
| DEAL | prescription_issued | Prescription Issued | boolean | |
| DEAL | follow_up_date | Follow-up Date | date | C F |
| BOOKING | visit_type | Visit Type | select | New, Follow-up, Teleconsult, Procedure |

Resources: Consult Room 1, Consult Room 2, Procedure Room, Teleconsult.

KPIs: Consultations (next 7d) · Patients (total) · Pending Lab Reports · Follow-ups Overdue ·
Consultation Revenue (MTD) · Follow-up Completion Rate.

Automations: follow-up due in 2 days → webhook `follow_up.due`; stage → Tests Ordered → task
"Chase lab report" (+3d); booking created → `appointment.scheduled`.

## 3. Auto Garage & Mechanics — `garage`

Terms: Vehicle(s) · Job Card(s) · Booking(s) · Bay(s) · Estimate/Invoice · Workshop Pipeline.
(Entity = the vehicle; owner details are fields — garages search by plate.)

**Pipeline "Workshop Pipeline"**: Booked In (10) → Inspection (25) → Estimate Sent (40) →
Approved (60) → Awaiting Parts (65) → In Repair (80) → Quality Check (90) → Ready for Pickup (95)
→ Delivered ✅ (100) · Declined ❌ (0)

| Target | Key | Label | Type | Flags / options |
| --- | --- | --- | --- | --- |
| ENTITY | plate_number | Plate Number | text | R C F |
| ENTITY | vin | VIN | text | pattern `^[A-HJ-NPR-Z0-9]{17}$` |
| ENTITY | make | Make | select | F · Toyota, Honda, Suzuki, Hyundai, Kia, Nissan, BMW, Mercedes, Audi, Ford, Other |
| ENTITY | model | Model | text | C |
| ENTITY | year | Year | number | min 1950 max 2030 |
| ENTITY | fuel_type | Fuel Type | select | Petrol, Diesel, Hybrid, Electric, CNG |
| ENTITY | current_mileage | Current Mileage (km) | number | min 0 |
| ENTITY | owner_name | Owner Name | text | |
| ENTITY | next_service_date | Next Service Due | date | C F |
| ENTITY | next_service_mileage | Next Service Mileage | number | |
| DEAL | job_type | Job Type | select | R C F · Periodic Service, Oil Change, Brakes, Suspension, Engine, Transmission, Electrical, AC, Body & Paint, Tyres & Alignment, Diagnostics |
| DEAL | mileage_in | Mileage In (km) | number | |
| DEAL | reported_issue | Reported Issue | textarea | |
| DEAL | mechanic | Assigned Mechanic | text | C F |
| DEAL | bay | Bay | select | F · Bay 1, Bay 2, Bay 3, Bay 4, Wash Bay |
| DEAL | parts_used | Parts Used | textarea | |
| DEAL | parts_cost | Parts Cost | currency | |
| DEAL | labour_hours | Labour Hours | number | |
| DEAL | promised_date | Promised Delivery | datetime | C |

KPIs: Active Repair Jobs · Ready for Pickup · Bay Revenue (MTD) · Avg Job Value (won, 90d) ·
Services Due (next 30d) · Awaiting Parts.

Automations: stage → Ready for Pickup → webhook `stage.changed` (n8n WhatsApp "your car is
ready"); service due in 7 days → webhook `service.due`; stage → Delivered → task "Set next
service date" (+1d).

## 4. Software House & Agency — `software`

Terms: Client/Lead(s) — `entity` = Client / Clients · `deal` = Opportunity / Opportunities ·
Meeting(s) · Resource: Team · Proposal/Invoice · Sales Pipeline.

**Pipeline "Sales Pipeline"**: Lead (10) → Qualified (20) → Discovery Call (35) →
Proposal / SOW Sent (55) → Negotiation (75) → Won ✅ (100) · Lost ❌ (0)

**Pipeline "Delivery"**: Kickoff → Sprint in Progress → UAT → Launched ✅ · Paused/Cancelled ❌

| Target | Key | Label | Type | Flags / options |
| --- | --- | --- | --- | --- |
| ENTITY | company_size | Company Size | select | F · 1-10, 11-50, 51-200, 201-1000, 1000+ |
| ENTITY | industry | Industry | text | F |
| ENTITY | website | Website | url | |
| ENTITY | country | Country | text | F |
| ENTITY | lead_source | Lead Source | select | F · Referral, Upwork, Clutch, LinkedIn, Website, Cold outreach, Event |
| DEAL | service_type | Service Type | select | R C F · Web App, Mobile App, SaaS MVP, AI/ML, UI/UX, DevOps, Staff Augmentation, Maintenance |
| DEAL | tech_stack | Tech Stack | multiselect | C · React, Next.js, Node.js, Python, Django, Laravel, Flutter, React Native, AWS, GCP |
| DEAL | billing_model | Billing Model | select | R F · Fixed Price, Milestone, Time & Materials, Monthly Retainer |
| DEAL | monthly_retainer | Monthly Retainer | currency | |
| DEAL | estimated_hours | Estimated Hours | number | |
| DEAL | proposal_url | Proposal / SOW Link | url | |
| DEAL | decision_date | Decision Date | date | C |
| DEAL | sprint_count | Sprints Planned | number | |

KPIs: Pipeline Value (open) · Weighted Pipeline (sum `weighted_value`) · Retainer
MRR (sum `monthly_retainer` on won retainer deals) · Win Rate (90d) · Proposals Out
(stage = Proposal) · Meetings (next 7d).

Automations: deal created → webhook `lead.created`; stage → Proposal Sent → task "Follow up on
proposal" (+3d); stage → Won → webhook `stage.changed` (n8n creates Slack channel + project).

## 5. Fintech — `fintech`

Terms: Merchant(s) · Application(s) · Call(s) · Resource: Analyst · Quote/Invoice · Onboarding Pipeline.

**Pipeline "Onboarding Pipeline"**: Application Received (10) → Documents Pending (25) →
KYC/KYB Review (45) → Risk Assessment (60) → Compliance Approval (75) → Integration / Go-live
(90) → Live ✅ (100) · Rejected ❌ (0)

| Target | Key | Label | Type | Flags / options |
| --- | --- | --- | --- | --- |
| ENTITY | legal_entity_name | Legal Entity Name | text | |
| ENTITY | registration_number | Registration / NTN | text | |
| ENTITY | business_category | Business Category (MCC) | select | F · Retail, E-commerce, Travel, Education, Healthcare, Digital Goods, Gaming, Crypto, Other |
| ENTITY | country | Country of Incorporation | text | F |
| ENTITY | kyc_status | KYC/KYB Status | select | C F · Not started, Pending documents, Under review, Verified, Rejected |
| ENTITY | compliance_tier | Compliance / Risk Tier | select | R C F · Tier 1 - Low, Tier 2 - Medium, Tier 3 - High |
| ENTITY | pep_screening | PEP / Sanctions Hit | boolean | F |
| ENTITY | monthly_txn_volume | Expected Monthly Volume | currency | C |
| ENTITY | integration_type | Integration | select | Hosted checkout, API, Plugin, Payment links |
| DEAL | product | Product | select | R C F · Payment Gateway, Wallet, Payouts, Cards Issuing, BNPL, Lending |
| DEAL | documents_received | Documents Received | multiselect | Certificate of Incorporation, Tax Certificate, Bank Statement, Director IDs, Proof of Address, Website T&Cs |
| DEAL | risk_score | Risk Score (0-100) | number | C · min 0 max 100 |
| DEAL | assigned_analyst | Compliance Analyst | text | F |
| DEAL | sla_due_date | SLA Due | date | C F |
| DEAL | mdr_rate | MDR (%) | number | min 0 max 10 |

KPIs: Applications in Review · Live Merchants (won) · Onboarding Approval Rate (90d) · Expected
Monthly Volume (live merchants, sum custom) · High-risk Merchants · SLA Breaches (overdue).

Automations: stage → KYC/KYB Review → webhook `stage.changed`; SLA due in 1 day → task "SLA at
risk"; stage → Live → webhook `merchant.live`.

## 6. Accountants & Tax Firms — `accounting`

Terms: Client(s) · Engagement(s) · Meeting(s) · Resource: Partner · Proposal/Invoice · Engagement Pipeline.

**Pipeline "Engagement Pipeline"**: Enquiry (10) → Engagement Letter Sent (30) → Documents
Requested (45) → Documents Received (60) → In Preparation (75) → Client Review (85) → Filed ✅
(100) · Withdrawn ❌ (0)

| Target | Key | Label | Type | Flags / options |
| --- | --- | --- | --- | --- |
| ENTITY | entity_type | Entity Type | select | R C F · Individual, Sole Proprietor, Partnership, Private Ltd, Public Ltd, Trust/NPO |
| ENTITY | tax_id | NTN / EIN / UTR | text | C |
| ENTITY | strn_vat | Sales Tax / VAT No. | text | |
| ENTITY | fiscal_year_end | Fiscal Year End | select | June, December, March, September |
| ENTITY | assigned_partner | Assigned Partner | text | F |
| ENTITY | annual_fee | Annual Fee | currency | |
| DEAL | service | Service | select | R C F · Income Tax Return, Sales Tax Return, Bookkeeping, Payroll, Audit, Company Formation, Withholding Statements, Advisory |
| DEAL | tax_year | Tax Year | text | R C F · pattern `^20\d{2}(-\d{2})?$` |
| DEAL | filing_status | Filing Status | select | C F · Not started, Awaiting documents, In progress, Ready to file, Filed, Extension filed |
| DEAL | filing_deadline | Filing Deadline | date | R C F |
| DEAL | document_checklist | Documents Received | multiselect | Bank statements, Salary certificate, Invoices, Expense receipts, Prior year return, Withholding certificates, Asset details |
| DEAL | fee | Engagement Fee | currency | |

KPIs: Deadlines (next 30d) · Overdue Filings · Filed This Year (won, ytd) · Awaiting Documents ·
Fees Billed (MTD invoices) · Engagements Active.

Automations: deadline in 14 days → webhook `deadline.approaching`; deadline in 3 days → task
"Final deadline check"; stage → Documents Requested → webhook `stage.changed` (n8n sends
WhatsApp checklist).

## 7. E-commerce Brand — `ecommerce`

Terms: Customer(s) · Case(s) · Call(s) · Resource: Agent · Quote/Invoice · CX Pipeline.

**Pipeline "Wholesale / B2B"**: New Lead (10) → Qualified (25) → Samples Sent (45) →
Pricing Sent (65) → Negotiation (80) → First Order ✅ (100) · Lost ❌ (0)

**Pipeline "Order Issues / RMA"**: Reported (10) → Investigating (30) → Return Approved (50) →
Item Received (70) → Refund / Replacement Sent (90) → Resolved ✅ (100) · Rejected ❌ (0)

| Target | Key | Label | Type | Flags / options |
| --- | --- | --- | --- | --- |
| ENTITY | customer_type | Customer Type | select | R C F · Retail, VIP, Wholesale, Influencer |
| ENTITY | lifetime_value | Lifetime Value (LTV) | currency | C F |
| ENTITY | total_orders | Total Orders | number | |
| ENTITY | last_order_date | Last Order Date | date | F |
| ENTITY | acquisition_channel | Acquisition Channel | select | F · Instagram, TikTok, Google, Meta Ads, Email, Marketplace, Referral |
| ENTITY | city | City | text | F |
| ENTITY | marketing_opt_in | Marketing Opt-in | boolean | |
| DEAL | case_type | Case Type | select | C F · Wholesale inquiry, Return, Exchange, Damaged item, Wrong item, Not delivered, Abandoned cart, Restock request |
| DEAL | order_number | Order Number | text | C |
| DEAL | sku | SKU | text | F |
| DEAL | channel | Channel | select | F · Shopify, WooCommerce, Daraz, Amazon, Instagram DM, WhatsApp |
| DEAL | moq | Min. Order Qty | number | |
| DEAL | resolution | Resolution | select | Refund, Replacement, Store credit, Repair, None |

KPIs: VIP Customers · Average LTV · Open RMA Cases · Wholesale Pipeline Value · New Customers
(30d) · RMA Resolution Rate (90d).

Automations: entity created with customer_type VIP → webhook `vip.created`; case created →
webhook `lead.created`; RMA stage → Refund Sent → task "Confirm customer received refund" (+5d).

## 8. Real Estate — `real_estate` (bonus)

Terms: Contact(s) · Deal(s) · Viewing(s) · Resource: Property · Offer/Invoice · Sales Pipeline.

Pipeline: New Lead (10) → Contacted (20) → Viewing Scheduled (40) → Offer Made (60) →
Negotiation (75) → Under Contract (90) → Closed ✅ (100) · Lost ❌ (0)

Fields: ENTITY `contact_role` (Buyer/Seller/Tenant/Landlord/Investor, R C F), `budget_min`,
`budget_max` (currency), `preferred_areas` (text, F), `pre_approved` (boolean);
DEAL `property_type` (Apartment/House/Plot/Commercial/Office, R C F), `listing_type`
(Sale/Rent, C F), `property_address` (text, C), `area_sqft` (number), `bedrooms` (number),
`commission_pct` (number), `closing_date` (date, C).

KPIs: Active Deals · Viewings (next 7d) · Pipeline Value · Closed Value (MTD, won) · Win Rate · Under Contract.

## 9. Law Firm — `law` (bonus)

Terms: Client(s) · Matter(s) · Consultation(s) · Resource: Lawyer · Fee Quote/Invoice · Matter Pipeline.

Pipeline: Intake (10) → Conflict Check (20) → Consultation (35) → Engagement Signed (60) →
Active Matter (75) → Hearing / Trial (85) → Closed – Won ✅ (100) · Closed – Lost/Withdrawn ❌ (0)

Fields: ENTITY `client_type` (Individual/Corporate, F), `conflict_cleared` (boolean, C F),
`id_number` (text); DEAL `practice_area` (Corporate/Family/Criminal/Civil/Property/Tax/IP/Labour,
R C F), `case_number` (text, C), `court` (text, F), `opposing_party` (text), `next_hearing_date`
(date, C F), `fee_arrangement` (Hourly/Fixed/Contingency/Retainer, F), `retainer_amount`
(currency).

KPIs: Active Matters · Hearings (next 7d via `next_hearing_date`) · New Intakes (30d) · Fees
Invoiced (MTD) · Conflict Checks Pending · Win Rate.

## 10. Custom Niche Builder — `custom`

The `custom` blueprint is deliberately minimal: generic terms (Contact / Deal / Booking /
Resource), one 5-stage pipeline (New → Qualified → Proposal → Won ✅ / Lost ❌), no custom
fields, generic KPIs (Contacts, Open Deals, Pipeline Value, Win Rate). The builder wizard edits a
draft `NicheBlueprint` JSON (validated by `nicheBlueprintSchema` Zod) and then provisions it
exactly like a built-in niche; the JSON is stored on `Tenant.customBlueprint` for export/clone.

## 11. Adding a new niche (checklist)

1. Create `src/config/niches/<key>.ts` exporting a `NicheBlueprint`.
2. Add the key to `NICHE_KEYS` in `src/types/blueprint.ts` and the registry in `index.ts`.
3. Run `npm run test` — `blueprints.test.ts` validates every blueprint against the Zod schema
   (unique keys, select options present, one won + one lost stage per sales pipeline, KPI
   references point at existing fields/stages).
4. Add a section here. Run `npm run db:seed` to get a demo workspace.
