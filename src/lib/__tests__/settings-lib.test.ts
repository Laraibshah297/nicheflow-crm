import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, newWebhookSecret, signWebhook, verifyWebhook } from "@/lib/crypto";
import { fieldDefinitionInputSchema, generalSettingsSchema, keyFromLabel, stageInputSchema, webhookEndpointInputSchema } from "@/lib/validation/settings";
import { eventCatalogue, isValidEventName } from "@/lib/webhook-events";
import { checkWebhookUrl, isPrivateAddress } from "@/server/webhooks/url-guard";

describe("secret encryption", () => {
  const key = randomBytes(32);
  it("round-trips and uses a fresh IV each time", () => {
    const s = newWebhookSecret();
    const a = encryptSecret(s, key);
    expect(a).not.toBe(encryptSecret(s, key));
    expect(decryptSecret(a, key)).toBe(s);
  });
  it("rejects tampering and the wrong key", () => {
    const enc = encryptSecret("whsec_abc", key);
    const [iv, tag, ct] = enc.split(":");
    const flipped = Buffer.from(ct, "base64");
    flipped[0] ^= 1;
    expect(() => decryptSecret([iv, tag, flipped.toString("base64")].join(":"), key)).toThrow();
    expect(() => decryptSecret(enc, randomBytes(32))).toThrow();
  });
});

describe("webhook signatures", () => {
  const secret = "whsec_test";
  const body = JSON.stringify({ id: "evt_1", type: "stage.changed" });
  const now = 1_765_795_331_000;
  const ts = Math.floor(now / 1000);
  it("matches the documented algorithm: hex HMAC-SHA256 of `${ts}.${body}`", () => {
    // Fixed vector so the n8n snippet in docs/05 stays truthful.
    expect(signWebhook("s3cret", 1700000000, "{}")).toBe("v1=" + createHmac("sha256", "s3cret").update("1700000000.{}").digest("hex"));
  });
  it("verifies, and rejects changed bodies, wrong secrets and stale timestamps", () => {
    const sig = signWebhook(secret, ts, body);
    expect(verifyWebhook(secret, ts, body, sig, now)).toBe(true);
    expect(verifyWebhook(secret, ts, body + " ", sig, now)).toBe(false);
    expect(verifyWebhook("whsec_other", ts, body, sig, now)).toBe(false);
    expect(verifyWebhook(secret, ts, body, sig, now + 301_000)).toBe(false);
    expect(verifyWebhook(secret, ts, body, "v1=00", now)).toBe(false);
  });
});

describe("SSRF guard", () => {
  it("classifies addresses", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "100.64.0.1"])
      expect(isPrivateAddress(a), a).toBe(true);
    for (const a of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) expect(isPrivateAddress(a), a).toBe(false);
  });
  it("rejects bad URLs at save time", () => {
    expect(checkWebhookUrl(" https://hooks.example.com/x ")).toBe("https://hooks.example.com/x");
    for (const u of ["not a url", "ftp://x.com", "https://user:pw@x.com", "https://localhost/a", "https://127.0.0.1/", "https://[::1]/", "https://10.0.0.5/", "https://metadata.internal/"])
      expect(() => checkWebhookUrl(u), u).toThrow();
  });
});

describe("settings schemas", () => {
  it("derives stable snake_case keys", () => {
    expect(keyFromLabel("Next Recall Date")).toBe("next_recall_date");
    expect(keyFromLabel("  Crème brûlée #2 ")).toBe("creme_brulee_2");
    expect(keyFromLabel("2nd opinion")).toBe("f_2nd_opinion");
    expect(keyFromLabel("!!!")).toBe("f_field");
  });
  it("validates stages, fields, general settings and endpoints", () => {
    expect(stageInputSchema.safeParse({ pipelineId: "p", name: "X", color: "#22C55E", probability: 50, isWon: true, isLost: true }).success).toBe(false);
    expect(stageInputSchema.parse({ pipelineId: "p", name: " X ", color: "#22C55E", probability: "40" }).probability).toBe(40);
    expect(fieldDefinitionInputSchema.safeParse({ target: "ENTITY", label: "Plan", type: "select", options: [] }).success).toBe(false);
    expect(fieldDefinitionInputSchema.safeParse({ target: "ENTITY", label: "Plan", type: "select", options: ["A", "A"] }).success).toBe(false);
    expect(fieldDefinitionInputSchema.safeParse({ target: "ENTITY", label: "Code", type: "text", pattern: "([" }).success).toBe(false);
    expect(fieldDefinitionInputSchema.parse({ target: "DEAL", label: "Km", type: "number", min: "", max: "5" })).toMatchObject({ min: undefined, max: 5 });
    expect(generalSettingsSchema.safeParse({ name: "Clinic", timezone: "Mars/Olympus", currency: "usd", staffSeesAllRecords: true }).success).toBe(false);
    expect(generalSettingsSchema.parse({ name: "Clinic", timezone: "Asia/Karachi", currency: "pkr", staffSeesAllRecords: false }).currency).toBe("PKR");
    expect(webhookEndpointInputSchema.parse({ url: "https://x.io", events: ["deal.won", "*"] }).events).toEqual(["*"]);
    expect(webhookEndpointInputSchema.safeParse({ url: "https://x.io", events: ["DROP TABLE"] }).success).toBe(false);
  });
  it("builds the event catalogue", () => {
    expect(isValidEventName("recall.due")).toBe(true);
    expect(isValidEventName("Recall")).toBe(false);
    const cat = eventCatalogue(["recall.due", "stage.changed", "recall.due"]);
    expect(cat[0]).toBe("entity.created");
    expect(cat.filter((e) => e === "recall.due")).toHaveLength(1);
    expect(cat.filter((e) => e === "stage.changed")).toHaveLength(1);
  });
});

describe("automation conditions", () => {
  const today = "2026-12-16";
  const data = { tier: "VIP", tags: ["a", "b"], km: 120000, next: "2026-12-20", last: "2026-12-01T09:00:00Z", empty: "" };
  it("supports the KPI operators", async () => {
    const { matchesConditions: m } = await import("@/lib/automation-match");
    expect(m(undefined, null, today)).toBe(true);
    expect(m([{ key: "tier", op: "eq", value: "VIP" }], data, today)).toBe(true);
    expect(m([{ key: "tags", op: "eq", value: "b" }], data, today)).toBe(true);
    expect(m([{ key: "tier", op: "neq", value: "VIP" }], data, today)).toBe(false);
    expect(m([{ key: "tier", op: "in", value: ["Gold", "VIP"] }], data, today)).toBe(true);
    expect(m([{ key: "km", op: "gte", value: 100000 }, { key: "km", op: "lte", value: 150000 }], data, today)).toBe(true);
    expect(m([{ key: "km", op: "gte", value: "100000" }], data, today)).toBe(false); // no string/number coercion
    expect(m([{ key: "empty", op: "exists" }], data, today)).toBe(false);
    expect(m([{ key: "missing", op: "exists", value: false }], data, today)).toBe(true);
    expect(m([{ key: "next", op: "due_within_days", value: 7 }], data, today)).toBe(true);
    expect(m([{ key: "next", op: "due_within_days", value: 3 }], data, today)).toBe(false);
    expect(m([{ key: "last", op: "overdue" }], data, today)).toBe(true);
    expect(m([{ key: "next", op: "not_overdue" }], data, today)).toBe(true);
    expect(m([{ key: "tier", op: "eq", value: "VIP" }, { key: "km", op: "lte", value: 1 }], data, today)).toBe(false);
  });
});

describe("onboardingInvitesSchema", () => {
  it("normalises emails, rejects duplicates, owners and >10 rows", async () => {
    const { onboardingInvitesSchema } = await import("@/lib/validation/settings");
    expect(onboardingInvitesSchema.parse([{ email: " A@B.co ", role: "STAFF" }])).toEqual([{ email: "a@b.co", role: "STAFF" }]);
    expect(onboardingInvitesSchema.safeParse([{ email: "a@b.co", role: "STAFF" }, { email: "A@b.co", role: "ADMIN" }]).success).toBe(false);
    expect(onboardingInvitesSchema.safeParse([{ email: "a@b.co", role: "OWNER" }]).success).toBe(false);
    const many = Array.from({ length: 11 }, (_, i) => ({ email: `u${i}@b.co`, role: "STAFF" as const }));
    expect(onboardingInvitesSchema.safeParse(many).success).toBe(false);
  });
});
