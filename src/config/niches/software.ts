import { defineBlueprint, stages, terms } from "./_helpers";

export const software = defineBlueprint({
  key: "software",
  version: 1,
  name: "Software House & Agency",
  tagline: "Clients · Opportunities · Proposals",
  description: "Qualify leads, send proposals/SOWs, track delivery sprints and retainer MRR.",
  icon: "CodeXml",
  defaultCurrency: "USD",
  terminology: terms({
    entity: { singular: "Client", plural: "Clients" },
    deal: { singular: "Opportunity", plural: "Opportunities" },
    booking: { singular: "Meeting", plural: "Meetings" },
    resource: { singular: "Team", plural: "Teams" },
    quote: { singular: "Proposal", plural: "Proposals" },
    pipeline: { singular: "Sales Pipeline", plural: "Sales Pipelines" },
  }),
  pipelines: [
    {
      key: "sales",
      name: "Sales Pipeline",
      isDefault: true,
      stages: stages([
        ["lead", "Lead", 10],
        ["qualified", "Qualified", 20],
        ["discovery_call", "Discovery Call", 35],
        ["proposal_sent", "Proposal / SOW Sent", 55],
        ["negotiation", "Negotiation", 75],
        ["won", "Won", 100, "won"],
        ["lost", "Lost", 0, "lost"],
      ]),
    },
    {
      key: "delivery",
      name: "Delivery",
      stages: stages([
        ["kickoff", "Kickoff", 20],
        ["sprint_in_progress", "Sprint in Progress", 50],
        ["uat", "UAT", 80],
        ["launched", "Launched", 100, "won"],
        ["paused", "Paused / Cancelled", 0, "lost"],
      ]),
    },
  ],
  fields: [
    { target: "ENTITY", key: "company_size", label: "Company Size", type: "select", filterable: true, options: ["1-10", "11-50", "51-200", "201-1000", "1000+"] },
    { target: "ENTITY", key: "industry", label: "Industry", type: "text", filterable: true },
    { target: "ENTITY", key: "website", label: "Website", type: "url" },
    { target: "ENTITY", key: "country", label: "Country", type: "text", filterable: true },
    { target: "ENTITY", key: "lead_source", label: "Lead Source", type: "select", filterable: true, options: ["Referral", "Upwork", "Clutch", "LinkedIn", "Website", "Cold outreach", "Event"] },
    { target: "DEAL", key: "service_type", label: "Service Type", type: "select", required: true, showOnCard: true, filterable: true, options: ["Web App", "Mobile App", "SaaS MVP", "AI/ML", "UI/UX", "DevOps", "Staff Augmentation", "Maintenance"] },
    { target: "DEAL", key: "tech_stack", label: "Tech Stack", type: "multiselect", showOnCard: true, options: ["React", "Next.js", "Node.js", "Python", "Django", "Laravel", "Flutter", "React Native", "AWS", "GCP"] },
    { target: "DEAL", key: "billing_model", label: "Billing Model", type: "select", required: true, filterable: true, options: ["Fixed Price", "Milestone", "Time & Materials", "Monthly Retainer"] },
    { target: "DEAL", key: "monthly_retainer", label: "Monthly Retainer", type: "currency", validation: { min: 0 } },
    { target: "DEAL", key: "estimated_hours", label: "Estimated Hours", type: "number", validation: { min: 0 } },
    { target: "DEAL", key: "proposal_url", label: "Proposal / SOW Link", type: "url" },
    { target: "DEAL", key: "decision_date", label: "Decision Date", type: "date", showOnCard: true },
    { target: "DEAL", key: "sprint_count", label: "Sprints Planned", type: "number", validation: { min: 0 } },
  ],
  kpis: [
    { key: "pipeline_value", label: "Pipeline Value", format: "currency", icon: "TrendingUp", metric: { kind: "sum", source: "deal", field: "value", where: { status: "open", pipelineKey: "sales" } } },
    { key: "weighted_pipeline", label: "Weighted Pipeline", format: "currency", icon: "Scale", metric: { kind: "sum", source: "deal", field: "weighted_value", where: { status: "open", pipelineKey: "sales" } } },
    { key: "retainer_mrr", label: "Retainer MRR", format: "currency", icon: "Repeat", metric: { kind: "sum", source: "deal", field: "custom.monthly_retainer", where: { status: "won", custom: [{ key: "billing_model", op: "eq", value: "Monthly Retainer" }] } } },
    {
      key: "win_rate_90d",
      label: "Win Rate (90d)",
      format: "percent",
      icon: "Trophy",
      metric: {
        kind: "ratio",
        numerator: { kind: "count", source: "deal", where: { pipelineKey: "sales", status: "won", period: "90d", periodField: "closedAt" } },
        denominator: { kind: "count", source: "deal", where: { pipelineKey: "sales", stageKeys: ["won", "lost"], period: "90d", periodField: "closedAt" } },
      },
    },
    { key: "proposals_out", label: "Proposals Out", format: "number", icon: "FileText", metric: { kind: "count", source: "deal", where: { pipelineKey: "sales", stageKeys: ["proposal_sent"] } } },
    { key: "meetings_next_7d", label: "Meetings (next 7 days)", format: "number", icon: "CalendarClock", metric: { kind: "count", source: "booking", where: { period: "next_7d" } } },
  ],
  automations: [
    { key: "lead_created_webhook", name: "New opportunity → webhook", trigger: { type: "event", event: "deal.created", pipelineKey: "sales" }, action: { type: "emit_webhook", event: "lead.created" } },
    { key: "proposal_follow_up", name: "Proposal sent → follow up in 3 days", trigger: { type: "event", event: "stage.changed", pipelineKey: "sales", stageKey: "proposal_sent" }, action: { type: "create_task", title: "Follow up on proposal", dueInDays: 3, priority: "HIGH" } },
    { key: "won_webhook", name: "Won → webhook (create project / Slack)", trigger: { type: "event", event: "stage.changed", pipelineKey: "sales", stageKey: "won" }, action: { type: "emit_webhook", event: "stage.changed" } },
  ],
  bookingResources: ["Sales", "Engineering", "Design"],
  demo: {
    entities: [
      {
        name: "Northwind Logistics", kind: "ORGANIZATION", email: "cto@northwind.example", source: "Clutch",
        customData: { company_size: "201-1000", industry: "Logistics", website: "https://northwind.example", country: "UAE", lead_source: "Clutch" },
        deals: [{ title: "Fleet tracking dashboard", value: 48000, stageKey: "proposal_sent", createdDaysAgo: 12, customData: { service_type: "Web App", tech_stack: ["Next.js", "Node.js", "AWS"], billing_model: "Milestone", estimated_hours: 900, proposal_url: "https://docs.example/northwind-sow", decision_date: "@+10d", sprint_count: 8 } }],
        bookings: [{ title: "Proposal walkthrough", inDays: 2, hour: 14, durationMinutes: 60, resource: "Sales" }],
      },
      {
        name: "BrightPath Health", kind: "ORGANIZATION", email: "ops@brightpath.example", source: "Referral",
        customData: { company_size: "51-200", industry: "Healthcare", country: "UK", lead_source: "Referral" },
        deals: [{ title: "Patient app maintenance retainer", value: 36000, stageKey: "won", createdDaysAgo: 30, customData: { service_type: "Maintenance", tech_stack: ["Flutter", "GCP"], billing_model: "Monthly Retainer", monthly_retainer: 3000 } }],
      },
      {
        name: "Kora Fintech", kind: "ORGANIZATION", email: "founders@kora.example", source: "LinkedIn",
        customData: { company_size: "11-50", industry: "Fintech", country: "Pakistan", lead_source: "LinkedIn" },
        deals: [{ title: "Lending SaaS MVP", value: 65000, stageKey: "negotiation", createdDaysAgo: 20, customData: { service_type: "SaaS MVP", tech_stack: ["Next.js", "Python", "AWS"], billing_model: "Fixed Price", estimated_hours: 1400, decision_date: "@+5d" } }],
      },
      {
        name: "Atlas Retail", kind: "ORGANIZATION", email: "it@atlas.example", source: "Website",
        customData: { company_size: "1000+", industry: "Retail", country: "Saudi Arabia", lead_source: "Website" },
        deals: [{ title: "Recommendation engine POC", value: 25000, stageKey: "discovery_call", createdDaysAgo: 4, customData: { service_type: "AI/ML", tech_stack: ["Python", "GCP"], billing_model: "Time & Materials" } }],
      },
      {
        name: "Lumen Studio", kind: "ORGANIZATION", email: "hello@lumen.example", source: "Upwork",
        customData: { company_size: "1-10", industry: "Media", country: "USA", lead_source: "Upwork" },
        deals: [
          { title: "Brand site redesign", value: 9000, stageKey: "lost", createdDaysAgo: 45, customData: { service_type: "UI/UX", billing_model: "Fixed Price" } },
          { title: "Design system retainer", value: 18000, stageKey: "lead", createdDaysAgo: 1, customData: { service_type: "UI/UX", billing_model: "Monthly Retainer", monthly_retainer: 1500 } },
        ],
      },
    ],
  },
});
