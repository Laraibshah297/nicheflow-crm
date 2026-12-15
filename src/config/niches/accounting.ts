import { defineBlueprint, stages, terms } from "./_helpers";

export const accounting = defineBlueprint({
  key: "accounting",
  version: 1,
  name: "Accountants & Tax Firm",
  tagline: "Clients · Engagements · Deadlines",
  description: "Manage engagements per tax year, chase document checklists and never miss a filing deadline.",
  icon: "Calculator",
  defaultCurrency: "PKR",
  terminology: terms({
    entity: { singular: "Client", plural: "Clients" },
    deal: { singular: "Engagement", plural: "Engagements" },
    booking: { singular: "Meeting", plural: "Meetings" },
    resource: { singular: "Partner", plural: "Partners" },
    quote: { singular: "Proposal", plural: "Proposals" },
    pipeline: { singular: "Engagement Pipeline", plural: "Engagement Pipelines" },
  }),
  pipelines: [
    {
      key: "engagement",
      name: "Engagement Pipeline",
      isDefault: true,
      stages: stages([
        ["enquiry", "Enquiry", 10],
        ["engagement_letter_sent", "Engagement Letter Sent", 30],
        ["documents_requested", "Documents Requested", 45],
        ["documents_received", "Documents Received", 60],
        ["in_preparation", "In Preparation", 75],
        ["client_review", "Client Review", 85],
        ["filed", "Filed", 100, "won"],
        ["withdrawn", "Withdrawn", 0, "lost"],
      ]),
    },
  ],
  fields: [
    { target: "ENTITY", key: "entity_type", label: "Entity Type", type: "select", required: true, showOnCard: true, filterable: true, options: ["Individual", "Sole Proprietor", "Partnership", "Private Ltd", "Public Ltd", "Trust/NPO"] },
    { target: "ENTITY", key: "tax_id", label: "NTN / EIN / UTR", type: "text", showOnCard: true },
    { target: "ENTITY", key: "strn_vat", label: "Sales Tax / VAT No.", type: "text" },
    { target: "ENTITY", key: "fiscal_year_end", label: "Fiscal Year End", type: "select", options: ["June", "December", "March", "September"] },
    { target: "ENTITY", key: "assigned_partner", label: "Assigned Partner", type: "text", filterable: true },
    { target: "ENTITY", key: "annual_fee", label: "Annual Fee", type: "currency", validation: { min: 0 } },
    { target: "DEAL", key: "service", label: "Service", type: "select", required: true, showOnCard: true, filterable: true, options: ["Income Tax Return", "Sales Tax Return", "Bookkeeping", "Payroll", "Audit", "Company Formation", "Withholding Statements", "Advisory"] },
    { target: "DEAL", key: "tax_year", label: "Tax Year", type: "text", required: true, showOnCard: true, filterable: true, placeholder: "2026 or 2025-26", validation: { pattern: "^20\\d{2}(-\\d{2})?$", patternMessage: "Use YYYY or YYYY-YY" } },
    { target: "DEAL", key: "filing_status", label: "Filing Status", type: "select", showOnCard: true, filterable: true, options: ["Not started", "Awaiting documents", "In progress", "Ready to file", "Filed", "Extension filed"] },
    { target: "DEAL", key: "filing_deadline", label: "Filing Deadline", type: "date", required: true, showOnCard: true, filterable: true },
    { target: "DEAL", key: "document_checklist", label: "Documents Received", type: "multiselect", options: ["Bank statements", "Salary certificate", "Invoices", "Expense receipts", "Prior year return", "Withholding certificates", "Asset details"] },
    { target: "DEAL", key: "fee", label: "Engagement Fee", type: "currency", validation: { min: 0 } },
  ],
  kpis: [
    { key: "deadlines_30d", label: "Deadlines (next 30 days)", format: "number", icon: "CalendarClock", metric: { kind: "count", source: "deal", where: { status: "open", custom: [{ key: "filing_deadline", op: "due_within_days", value: 30 }] } } },
    { key: "overdue_filings", label: "Overdue Filings", format: "number", icon: "AlarmClock", metric: { kind: "count", source: "deal", where: { status: "open", custom: [{ key: "filing_deadline", op: "overdue" }] } } },
    { key: "filed_ytd", label: "Filed This Year", format: "number", icon: "FileCheck", metric: { kind: "count", source: "deal", where: { status: "won", period: "ytd", periodField: "closedAt" } } },
    { key: "awaiting_documents", label: "Awaiting Documents", format: "number", icon: "FolderClock", metric: { kind: "count", source: "deal", where: { stageKeys: ["documents_requested"] } } },
    { key: "fees_billed_mtd", label: "Fees Billed (MTD)", format: "currency", icon: "Banknote", metric: { kind: "sum", source: "invoice", field: "total", where: { invoiceKind: "INVOICE", period: "mtd", periodField: "issuedAt", invoiceStatus: ["SENT", "PAID", "OVERDUE"] } } },
    { key: "active_engagements", label: "Active Engagements", format: "number", icon: "Briefcase", metric: { kind: "count", source: "deal", where: { status: "open" } } },
  ],
  automations: [
    { key: "deadline_14d_webhook", name: "Deadline in 14 days → webhook", trigger: { type: "date_field_due", target: "DEAL", fieldKey: "filing_deadline", offsetDays: -14 }, action: { type: "emit_webhook", event: "deadline.approaching" } },
    { key: "deadline_3d_task", name: "Deadline in 3 days → task", trigger: { type: "date_field_due", target: "DEAL", fieldKey: "filing_deadline", offsetDays: -3 }, action: { type: "create_task", title: "Final deadline check", dueInDays: 0, priority: "HIGH" } },
    { key: "documents_requested_webhook", name: "Documents requested → webhook (WhatsApp checklist)", trigger: { type: "event", event: "stage.changed", pipelineKey: "engagement", stageKey: "documents_requested" }, action: { type: "emit_webhook", event: "stage.changed" } },
  ],
  bookingResources: ["Partner – Hina", "Partner – Faisal", "Associate Pool"],
  demo: {
    entities: [
      {
        name: "Rehman Textiles (Pvt) Ltd", kind: "ORGANIZATION", email: "cfo@rehmantex.example",
        customData: { entity_type: "Private Ltd", tax_id: "4123456-8", strn_vat: "17-00-1234-567-89", fiscal_year_end: "June", assigned_partner: "Hina", annual_fee: 600000 },
        deals: [{ title: "Corporate return TY2026", value: 350000, stageKey: "in_preparation", createdDaysAgo: 40, customData: { service: "Income Tax Return", tax_year: "2026", filing_status: "In progress", filing_deadline: "@+16d", document_checklist: ["Bank statements", "Invoices", "Prior year return"], fee: 350000 } }],
      },
      {
        name: "Dr. Khalid Mehmood", email: "khalid@example.com",
        customData: { entity_type: "Individual", tax_id: "3520212345671", fiscal_year_end: "June", assigned_partner: "Faisal", annual_fee: 45000 },
        deals: [{ title: "Salaried + rental return", value: 45000, stageKey: "documents_requested", createdDaysAgo: 8, customData: { service: "Income Tax Return", tax_year: "2026", filing_status: "Awaiting documents", filing_deadline: "@+9d", document_checklist: ["Salary certificate"], fee: 45000 } }],
      },
      {
        name: "GreenLeaf Cafe", kind: "ORGANIZATION", email: "owner@greenleaf.example",
        customData: { entity_type: "Sole Proprietor", tax_id: "7788990-1", fiscal_year_end: "June", assigned_partner: "Hina", annual_fee: 120000 },
        deals: [
          { title: "Monthly sales tax return", value: 15000, stageKey: "client_review", createdDaysAgo: 3, customData: { service: "Sales Tax Return", tax_year: "2026-27", filing_status: "Ready to file", filing_deadline: "@-1d", fee: 15000 } },
          { title: "Bookkeeping retainer", value: 120000, stageKey: "filed", createdDaysAgo: 60, customData: { service: "Bookkeeping", tax_year: "2026", filing_status: "Filed", filing_deadline: "@-30d", fee: 120000 } },
        ],
      },
      {
        name: "Nova Tech Partners", kind: "ORGANIZATION", email: "admin@novatech.example",
        customData: { entity_type: "Partnership", assigned_partner: "Faisal" },
        deals: [{ title: "AOP formation + NTN", value: 80000, stageKey: "engagement_letter_sent", createdDaysAgo: 2, customData: { service: "Company Formation", tax_year: "2026-27", filing_status: "Not started", filing_deadline: "@+45d", fee: 80000 } }],
        bookings: [{ title: "Onboarding meeting", inDays: 2, hour: 12, durationMinutes: 45, resource: "Partner – Faisal" }],
      },
    ],
  },
});
