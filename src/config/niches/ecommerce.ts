import { defineBlueprint, stages, terms } from "./_helpers";

export const ecommerce = defineBlueprint({
  key: "ecommerce",
  version: 1,
  name: "E-commerce Brand",
  tagline: "Customers · Wholesale · Returns",
  description: "Know your VIPs and LTV, close wholesale/B2B leads, and resolve order issues and RMAs fast.",
  icon: "ShoppingBag",
  defaultCurrency: "USD",
  terminology: terms({
    entity: { singular: "Customer", plural: "Customers" },
    deal: { singular: "Case", plural: "Cases" },
    booking: { singular: "Call", plural: "Calls" },
    resource: { singular: "Agent", plural: "Agents" },
    pipeline: { singular: "Pipeline", plural: "Pipelines" },
  }),
  pipelines: [
    {
      key: "wholesale",
      name: "Wholesale / B2B",
      isDefault: true,
      stages: stages([
        ["new_lead", "New Lead", 10],
        ["qualified", "Qualified", 25],
        ["samples_sent", "Samples Sent", 45],
        ["pricing_sent", "Pricing Sent", 65],
        ["negotiation", "Negotiation", 80],
        ["first_order", "First Order", 100, "won"],
        ["lost", "Lost", 0, "lost"],
      ]),
    },
    {
      key: "rma",
      name: "Order Issues / RMA",
      stages: stages([
        ["reported", "Reported", 10],
        ["investigating", "Investigating", 30],
        ["return_approved", "Return Approved", 50],
        ["item_received", "Item Received", 70],
        ["refund_sent", "Refund / Replacement Sent", 90],
        ["resolved", "Resolved", 100, "won"],
        ["rejected", "Rejected", 0, "lost"],
      ]),
    },
  ],
  fields: [
    { target: "ENTITY", key: "customer_type", label: "Customer Type", type: "select", required: true, showOnCard: true, filterable: true, options: ["Retail", "VIP", "Wholesale", "Influencer"] },
    { target: "ENTITY", key: "lifetime_value", label: "Lifetime Value (LTV)", type: "currency", showOnCard: true, filterable: true, validation: { min: 0 } },
    { target: "ENTITY", key: "total_orders", label: "Total Orders", type: "number", validation: { min: 0 } },
    { target: "ENTITY", key: "last_order_date", label: "Last Order Date", type: "date", filterable: true },
    { target: "ENTITY", key: "acquisition_channel", label: "Acquisition Channel", type: "select", filterable: true, options: ["Instagram", "TikTok", "Google", "Meta Ads", "Email", "Marketplace", "Referral"] },
    { target: "ENTITY", key: "city", label: "City", type: "text", filterable: true },
    { target: "ENTITY", key: "marketing_opt_in", label: "Marketing Opt-in", type: "boolean" },
    { target: "DEAL", key: "case_type", label: "Case Type", type: "select", showOnCard: true, filterable: true, options: ["Wholesale inquiry", "Return", "Exchange", "Damaged item", "Wrong item", "Not delivered", "Abandoned cart", "Restock request"] },
    { target: "DEAL", key: "order_number", label: "Order Number", type: "text", showOnCard: true },
    { target: "DEAL", key: "sku", label: "SKU", type: "text", filterable: true },
    { target: "DEAL", key: "channel", label: "Channel", type: "select", filterable: true, options: ["Shopify", "WooCommerce", "Daraz", "Amazon", "Instagram DM", "WhatsApp"] },
    { target: "DEAL", key: "moq", label: "Min. Order Qty", type: "number", validation: { min: 0 } },
    { target: "DEAL", key: "resolution", label: "Resolution", type: "select", options: ["Refund", "Replacement", "Store credit", "Repair", "None"] },
  ],
  kpis: [
    { key: "vip_customers", label: "VIP Customers", format: "number", icon: "Crown", metric: { kind: "count", source: "entity", where: { custom: [{ key: "customer_type", op: "eq", value: "VIP" }] } } },
    { key: "avg_ltv", label: "Average LTV", format: "currency", icon: "Gem", metric: { kind: "avg", source: "entity", field: "custom.lifetime_value" } },
    { key: "open_rma", label: "Open RMA Cases", format: "number", icon: "PackageX", metric: { kind: "count", source: "deal", where: { status: "open", pipelineKey: "rma" } } },
    { key: "wholesale_pipeline", label: "Wholesale Pipeline", format: "currency", icon: "TrendingUp", metric: { kind: "sum", source: "deal", field: "value", where: { status: "open", pipelineKey: "wholesale" } } },
    { key: "new_customers_30d", label: "New Customers (30d)", format: "number", icon: "UserPlus", metric: { kind: "count", source: "entity", where: { period: "30d" } } },
    {
      key: "rma_resolution_rate",
      label: "RMA Resolution Rate",
      format: "percent",
      icon: "BadgeCheck",
      metric: {
        kind: "ratio",
        numerator: { kind: "count", source: "deal", where: { pipelineKey: "rma", status: "won" } },
        denominator: { kind: "count", source: "deal", where: { pipelineKey: "rma" } },
      },
    },
  ],
  automations: [
    { key: "vip_created_webhook", name: "New VIP customer → webhook", trigger: { type: "event", event: "entity.created", where: [{ key: "customer_type", op: "eq", value: "VIP" }] }, action: { type: "emit_webhook", event: "vip.created" } },
    { key: "case_created_webhook", name: "New case → webhook", trigger: { type: "event", event: "deal.created" }, action: { type: "emit_webhook", event: "lead.created" } },
    { key: "refund_confirm_task", name: "Refund sent → confirm receipt", trigger: { type: "event", event: "stage.changed", pipelineKey: "rma", stageKey: "refund_sent" }, action: { type: "create_task", title: "Confirm customer received refund", dueInDays: 5 } },
  ],
  bookingResources: ["CX Team", "Wholesale Team"],
  demo: {
    entities: [
      {
        name: "Hira Batool", email: "hira@example.com", phone: "+923001231231", tags: ["vip"],
        customData: { customer_type: "VIP", lifetime_value: 2350, total_orders: 18, last_order_date: "@-6d", acquisition_channel: "Instagram", city: "Lahore", marketing_opt_in: true },
        deals: [{ title: "Damaged kurta – #10482", value: 85, pipelineKey: "rma", stageKey: "return_approved", createdDaysAgo: 3, customData: { case_type: "Damaged item", order_number: "#10482", sku: "KRT-LAWN-M-01", channel: "Shopify", resolution: "Replacement" } }],
      },
      {
        name: "Daniyal Shah", email: "daniyal@example.com",
        customData: { customer_type: "Retail", lifetime_value: 140, total_orders: 2, last_order_date: "@-40d", acquisition_channel: "Meta Ads", city: "Karachi" },
        deals: [{ title: "Not delivered – #10511", value: 60, pipelineKey: "rma", stageKey: "investigating", createdDaysAgo: 1, customData: { case_type: "Not delivered", order_number: "#10511", channel: "WhatsApp" } }],
      },
      {
        name: "Threadline Boutiques", kind: "ORGANIZATION", email: "buying@threadline.example",
        customData: { customer_type: "Wholesale", lifetime_value: 12000, total_orders: 3, acquisition_channel: "Referral", city: "Dubai" },
        deals: [{ title: "Spring collection wholesale", value: 18000, pipelineKey: "wholesale", stageKey: "pricing_sent", createdDaysAgo: 10, customData: { case_type: "Wholesale inquiry", sku: "SPRING-26", moq: 300 } }],
      },
      {
        name: "Marhaba Stores", kind: "ORGANIZATION", email: "procure@marhaba.example",
        customData: { customer_type: "Wholesale", lifetime_value: 0, acquisition_channel: "Google", city: "Riyadh" },
        deals: [{ title: "Unstitched lawn – 500 units", value: 22000, pipelineKey: "wholesale", stageKey: "samples_sent", createdDaysAgo: 5, customData: { case_type: "Wholesale inquiry", moq: 500 } }],
      },
      {
        name: "Zoya Kamal", email: "zoya@example.com", tags: ["influencer"],
        customData: { customer_type: "Influencer", lifetime_value: 600, total_orders: 6, last_order_date: "@-12d", acquisition_channel: "TikTok", city: "Islamabad", marketing_opt_in: true },
        deals: [
          { title: "Exchange size – #10377", value: 45, pipelineKey: "rma", stageKey: "resolved", createdDaysAgo: 15, customData: { case_type: "Exchange", order_number: "#10377", resolution: "Replacement" } },
          { title: "Restock alert – Midnight Abaya", value: 0, pipelineKey: "rma", stageKey: "reported", createdDaysAgo: 0, customData: { case_type: "Restock request", sku: "ABY-MID-S" } },
        ],
      },
      {
        name: "Ahmed Khan", email: "ahmed.k@example.com", tags: ["vip"],
        customData: { customer_type: "VIP", lifetime_value: 3100, total_orders: 24, last_order_date: "@-2d", acquisition_channel: "Email", city: "Lahore", marketing_opt_in: true },
      },
    ],
  },
});
