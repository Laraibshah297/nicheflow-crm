import { defineBlueprint, stages, terms } from "./_helpers";

export const realEstate = defineBlueprint({
  key: "real_estate",
  version: 1,
  name: "Real Estate",
  tagline: "Contacts · Deals · Viewings",
  description: "Match buyers and tenants to listings, schedule viewings, and close deals.",
  icon: "Building",
  defaultCurrency: "USD",
  terminology: terms({
    entity: { singular: "Contact", plural: "Contacts" },
    deal: { singular: "Deal", plural: "Deals" },
    booking: { singular: "Viewing", plural: "Viewings" },
    resource: { singular: "Property", plural: "Properties" },
    quote: { singular: "Offer", plural: "Offers" },
    pipeline: { singular: "Sales Pipeline", plural: "Sales Pipelines" },
  }),
  pipelines: [
    {
      key: "sales",
      name: "Sales Pipeline",
      isDefault: true,
      stages: stages([
        ["new_lead", "New Lead", 10],
        ["contacted", "Contacted", 20],
        ["viewing_scheduled", "Viewing Scheduled", 40],
        ["offer_made", "Offer Made", 60],
        ["negotiation", "Negotiation", 75],
        ["under_contract", "Under Contract", 90],
        ["closed", "Closed", 100, "won"],
        ["lost", "Lost", 0, "lost"],
      ]),
    },
  ],
  fields: [
    { target: "ENTITY", key: "contact_role", label: "Role", type: "select", required: true, showOnCard: true, filterable: true, options: ["Buyer", "Seller", "Tenant", "Landlord", "Investor"] },
    { target: "ENTITY", key: "budget_min", label: "Budget (min)", type: "currency", validation: { min: 0 } },
    { target: "ENTITY", key: "budget_max", label: "Budget (max)", type: "currency", validation: { min: 0 } },
    { target: "ENTITY", key: "preferred_areas", label: "Preferred Areas", type: "text", filterable: true },
    { target: "ENTITY", key: "pre_approved", label: "Mortgage Pre-approved", type: "boolean" },
    { target: "DEAL", key: "property_type", label: "Property Type", type: "select", required: true, showOnCard: true, filterable: true, options: ["Apartment", "House", "Plot", "Commercial", "Office"] },
    { target: "DEAL", key: "listing_type", label: "Listing Type", type: "select", showOnCard: true, filterable: true, options: ["Sale", "Rent"] },
    { target: "DEAL", key: "property_address", label: "Property Address", type: "text", showOnCard: true },
    { target: "DEAL", key: "area_sqft", label: "Area (sq ft)", type: "number", validation: { min: 0 } },
    { target: "DEAL", key: "bedrooms", label: "Bedrooms", type: "number", validation: { min: 0, max: 20 } },
    { target: "DEAL", key: "commission_pct", label: "Commission (%)", type: "number", validation: { min: 0, max: 20 } },
    { target: "DEAL", key: "closing_date", label: "Closing Date", type: "date", showOnCard: true },
  ],
  kpis: [
    { key: "active_deals", label: "Active Deals", format: "number", icon: "Handshake", metric: { kind: "count", source: "deal", where: { status: "open" } } },
    { key: "viewings_next_7d", label: "Viewings (next 7 days)", format: "number", icon: "CalendarClock", metric: { kind: "count", source: "booking", where: { period: "next_7d" } } },
    { key: "pipeline_value", label: "Pipeline Value", format: "currency", icon: "TrendingUp", metric: { kind: "sum", source: "deal", field: "value", where: { status: "open" } } },
    { key: "closed_value_mtd", label: "Closed Value (MTD)", format: "currency", icon: "Banknote", metric: { kind: "sum", source: "deal", field: "value", where: { status: "won", period: "mtd", periodField: "closedAt" } } },
    {
      key: "win_rate",
      label: "Win Rate",
      format: "percent",
      icon: "Trophy",
      metric: {
        kind: "ratio",
        numerator: { kind: "count", source: "deal", where: { status: "won" } },
        denominator: { kind: "count", source: "deal", where: { stageKeys: ["closed", "lost"] } },
      },
    },
    { key: "under_contract", label: "Under Contract", format: "number", icon: "Signature", metric: { kind: "count", source: "deal", where: { stageKeys: ["under_contract"] } } },
  ],
  automations: [
    { key: "lead_created_webhook", name: "New lead → webhook", trigger: { type: "event", event: "deal.created" }, action: { type: "emit_webhook", event: "lead.created" } },
    { key: "viewing_webhook", name: "Viewing booked → webhook", trigger: { type: "event", event: "appointment.scheduled" }, action: { type: "emit_webhook", event: "appointment.scheduled" } },
    { key: "offer_follow_up", name: "Offer made → follow up in 2 days", trigger: { type: "event", event: "stage.changed", pipelineKey: "sales", stageKey: "offer_made" }, action: { type: "create_task", title: "Chase offer response", dueInDays: 2 } },
  ],
  bookingResources: ["DHA Phase 6 – 1 Kanal", "Gulberg Apartment 3B", "Bahria Plot 112"],
  demo: {
    entities: [
      {
        name: "Saad Iqbal", phone: "+923004440001",
        customData: { contact_role: "Buyer", budget_min: 300000, budget_max: 450000, preferred_areas: "DHA, Gulberg", pre_approved: true },
        deals: [{ title: "1 Kanal house – DHA Phase 6", value: 420000, stageKey: "offer_made", createdDaysAgo: 14, customData: { property_type: "House", listing_type: "Sale", property_address: "DHA Phase 6, Lahore", area_sqft: 4500, bedrooms: 5, commission_pct: 2, closing_date: "@+30d" } }],
        bookings: [{ title: "Second viewing", inDays: 1, hour: 16, durationMinutes: 45, resource: "DHA Phase 6 – 1 Kanal" }],
      },
      {
        name: "Mahnoor Aziz", phone: "+923214440002",
        customData: { contact_role: "Tenant", budget_max: 1500, preferred_areas: "Gulberg" },
        deals: [{ title: "3-bed apartment rental", value: 18000, stageKey: "viewing_scheduled", createdDaysAgo: 3, customData: { property_type: "Apartment", listing_type: "Rent", property_address: "Gulberg III, Lahore", bedrooms: 3, commission_pct: 8 } }],
        bookings: [{ title: "Viewing – Apt 3B", inDays: 2, hour: 11, durationMinutes: 30, resource: "Gulberg Apartment 3B" }],
      },
      {
        name: "Tariq Holdings", kind: "ORGANIZATION", email: "invest@tariqholdings.example",
        customData: { contact_role: "Investor", budget_min: 1000000, budget_max: 3000000, preferred_areas: "Bahria Town" },
        deals: [
          { title: "Commercial plot portfolio", value: 1200000, stageKey: "negotiation", createdDaysAgo: 22, customData: { property_type: "Plot", listing_type: "Sale", property_address: "Bahria Town Precinct 1", commission_pct: 1.5 } },
          { title: "Office floor – Blue Area", value: 850000, stageKey: "closed", createdDaysAgo: 35, customData: { property_type: "Office", listing_type: "Sale", area_sqft: 8000, commission_pct: 1.5 } },
        ],
      },
      {
        name: "Rabia Anwar", phone: "+923334440004",
        customData: { contact_role: "Seller", preferred_areas: "Model Town" },
        deals: [{ title: "List 10 Marla house – Model Town", value: 260000, stageKey: "new_lead", createdDaysAgo: 1, customData: { property_type: "House", listing_type: "Sale", property_address: "Model Town, Lahore", bedrooms: 4 } }],
      },
    ],
  },
});
