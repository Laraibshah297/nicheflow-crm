import { defineBlueprint, stages, terms } from "./_helpers";

export const law = defineBlueprint({
  key: "law",
  version: 1,
  name: "Law Firm",
  tagline: "Clients · Matters · Hearings",
  description: "Run intake and conflict checks, track matters through hearings, and stay on top of court dates.",
  icon: "Scale",
  defaultCurrency: "USD",
  terminology: terms({
    entity: { singular: "Client", plural: "Clients" },
    deal: { singular: "Matter", plural: "Matters" },
    booking: { singular: "Consultation", plural: "Consultations" },
    resource: { singular: "Lawyer", plural: "Lawyers" },
    quote: { singular: "Fee Quote", plural: "Fee Quotes" },
    pipeline: { singular: "Matter Pipeline", plural: "Matter Pipelines" },
  }),
  pipelines: [
    {
      key: "matters",
      name: "Matter Pipeline",
      isDefault: true,
      stages: stages([
        ["intake", "Intake", 10],
        ["conflict_check", "Conflict Check", 20],
        ["consultation", "Consultation", 35],
        ["engagement_signed", "Engagement Signed", 60],
        ["active_matter", "Active Matter", 75],
        ["hearing_trial", "Hearing / Trial", 85],
        ["closed_won", "Closed – Won", 100, "won"],
        ["closed_lost", "Closed – Lost/Withdrawn", 0, "lost"],
      ]),
    },
  ],
  fields: [
    { target: "ENTITY", key: "client_type", label: "Client Type", type: "select", filterable: true, options: ["Individual", "Corporate"] },
    { target: "ENTITY", key: "conflict_cleared", label: "Conflict Cleared", type: "boolean", showOnCard: true, filterable: true },
    { target: "ENTITY", key: "id_number", label: "CNIC / ID Number", type: "text" },
    { target: "DEAL", key: "practice_area", label: "Practice Area", type: "select", required: true, showOnCard: true, filterable: true, options: ["Corporate", "Family", "Criminal", "Civil", "Property", "Tax", "IP", "Labour"] },
    { target: "DEAL", key: "case_number", label: "Case Number", type: "text", showOnCard: true },
    { target: "DEAL", key: "court", label: "Court", type: "text", filterable: true },
    { target: "DEAL", key: "opposing_party", label: "Opposing Party", type: "text" },
    { target: "DEAL", key: "next_hearing_date", label: "Next Hearing", type: "date", showOnCard: true, filterable: true },
    { target: "DEAL", key: "fee_arrangement", label: "Fee Arrangement", type: "select", filterable: true, options: ["Hourly", "Fixed", "Contingency", "Retainer"] },
    { target: "DEAL", key: "retainer_amount", label: "Retainer Amount", type: "currency", validation: { min: 0 } },
  ],
  kpis: [
    { key: "active_matters", label: "Active Matters", format: "number", icon: "Briefcase", metric: { kind: "count", source: "deal", where: { status: "open" } } },
    { key: "hearings_next_7d", label: "Hearings (next 7 days)", format: "number", icon: "Gavel", metric: { kind: "count", source: "deal", where: { status: "open", custom: [{ key: "next_hearing_date", op: "due_within_days", value: 7 }] } } },
    { key: "new_intakes_30d", label: "New Intakes (30d)", format: "number", icon: "Inbox", metric: { kind: "count", source: "deal", where: { period: "30d" } } },
    { key: "fees_invoiced_mtd", label: "Fees Invoiced (MTD)", format: "currency", icon: "Banknote", metric: { kind: "sum", source: "invoice", field: "total", where: { invoiceKind: "INVOICE", period: "mtd", periodField: "issuedAt" } } },
    { key: "conflict_pending", label: "Conflict Checks Pending", format: "number", icon: "ShieldQuestionMark", metric: { kind: "count", source: "deal", where: { stageKeys: ["conflict_check"] } } },
    {
      key: "win_rate",
      label: "Win Rate",
      format: "percent",
      icon: "Trophy",
      metric: {
        kind: "ratio",
        numerator: { kind: "count", source: "deal", where: { status: "won" } },
        denominator: { kind: "count", source: "deal", where: { stageKeys: ["closed_won", "closed_lost"] } },
      },
    },
  ],
  automations: [
    { key: "hearing_reminder", name: "Hearing in 2 days → webhook", trigger: { type: "date_field_due", target: "DEAL", fieldKey: "next_hearing_date", offsetDays: -2 }, action: { type: "emit_webhook", event: "hearing.upcoming" } },
    { key: "conflict_check_task", name: "Intake → run conflict check", trigger: { type: "event", event: "deal.created" }, action: { type: "create_task", title: "Run conflict check", dueInDays: 1, priority: "HIGH" } },
  ],
  bookingResources: ["Senior Partner", "Associate", "Paralegal"],
  demo: {
    entities: [
      {
        name: "Meridian Foods Ltd", kind: "ORGANIZATION", email: "legal@meridian.example",
        customData: { client_type: "Corporate", conflict_cleared: true },
        deals: [{ title: "Trademark opposition – 'Meri'", value: 12000, stageKey: "hearing_trial", createdDaysAgo: 60, customData: { practice_area: "IP", case_number: "TM-OPP-2026-118", court: "IPO Registrar", opposing_party: "Meri Brands", next_hearing_date: "@+4d", fee_arrangement: "Fixed", retainer_amount: 4000 } }],
      },
      {
        name: "Asma Jahangir (client)", phone: "+923005550101",
        customData: { client_type: "Individual", conflict_cleared: true, id_number: "35202-1234567-8" },
        deals: [{ title: "Custody petition", value: 6000, stageKey: "active_matter", createdDaysAgo: 30, customData: { practice_area: "Family", case_number: "GW-551/2026", court: "Family Court Lahore", next_hearing_date: "@+12d", fee_arrangement: "Retainer", retainer_amount: 2000 } }],
      },
      {
        name: "Orbit Logistics", kind: "ORGANIZATION", email: "hr@orbit.example",
        customData: { client_type: "Corporate", conflict_cleared: false },
        deals: [{ title: "Wrongful termination defence", value: 9000, stageKey: "conflict_check", createdDaysAgo: 1, customData: { practice_area: "Labour", opposing_party: "Former employee", fee_arrangement: "Hourly" } }],
        bookings: [{ title: "Initial consultation", inDays: 2, hour: 15, durationMinutes: 60, resource: "Senior Partner" }],
      },
      {
        name: "Faisal Builders", kind: "ORGANIZATION", email: "md@faisalbuilders.example",
        customData: { client_type: "Corporate", conflict_cleared: true },
        deals: [{ title: "Land title dispute", value: 15000, stageKey: "closed_won", createdDaysAgo: 90, customData: { practice_area: "Property", case_number: "CS-221/2025", court: "Civil Court", fee_arrangement: "Contingency" } }],
      },
    ],
  },
});
