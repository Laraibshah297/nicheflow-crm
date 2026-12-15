import { defineBlueprint, stages, terms } from "./_helpers";

/**
 * Minimal starting point for the Custom Niche Builder. The builder edits a copy of this
 * (or of any other blueprint) and provisions it like a built-in niche.
 */
export const custom = defineBlueprint({
  key: "custom",
  version: 1,
  name: "Custom",
  tagline: "Define your own labels, stages & fields",
  description: "Start from a clean, generic CRM and shape it to your business with the Custom Niche Builder.",
  icon: "Sparkles",
  terminology: terms({}),
  pipelines: [
    {
      key: "sales",
      name: "Sales Pipeline",
      isDefault: true,
      stages: stages([
        ["new", "New", 10],
        ["qualified", "Qualified", 30],
        ["proposal", "Proposal", 60],
        ["won", "Won", 100, "won"],
        ["lost", "Lost", 0, "lost"],
      ]),
    },
  ],
  fields: [],
  kpis: [
    { key: "contacts", label: "Contacts", format: "number", icon: "Users", metric: { kind: "count", source: "entity" } },
    { key: "open_deals", label: "Open Deals", format: "number", icon: "Layers", metric: { kind: "count", source: "deal", where: { status: "open" } } },
    { key: "pipeline_value", label: "Pipeline Value", format: "currency", icon: "TrendingUp", metric: { kind: "sum", source: "deal", field: "value", where: { status: "open" } } },
    {
      key: "win_rate",
      label: "Win Rate",
      format: "percent",
      icon: "Trophy",
      metric: {
        kind: "ratio",
        numerator: { kind: "count", source: "deal", where: { status: "won" } },
        denominator: { kind: "count", source: "deal", where: { stageKeys: ["won", "lost"] } },
      },
    },
  ],
  automations: [
    { key: "deal_created_webhook", name: "New deal → webhook", trigger: { type: "event", event: "deal.created" }, action: { type: "emit_webhook", event: "lead.created" } },
  ],
  bookingResources: [],
  demo: {
    entities: [
      { name: "Jordan Lee", email: "jordan@example.com", deals: [{ title: "Starter package", value: 1200, stageKey: "qualified", createdDaysAgo: 3 }] },
      { name: "Priya Nair", email: "priya@example.com", deals: [{ title: "Annual plan", value: 4800, stageKey: "proposal", createdDaysAgo: 8 }] },
      { name: "Globex Corp", kind: "ORGANIZATION", email: "buyer@globex.example", deals: [{ title: "Enterprise pilot", value: 15000, stageKey: "won", createdDaysAgo: 20 }] },
    ],
  },
});
