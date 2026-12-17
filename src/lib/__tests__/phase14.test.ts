import { describe, expect, it } from "vitest";
import { clientIp } from "@/lib/client-ip";
import { checkEnv } from "@/lib/env";
import { notificationPrefsSchema } from "@/lib/notifications";

const h = (o: Record<string, string>) => new Headers(o);
const good = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://u:p@db:5432/x",
  AUTH_SECRET: "a".repeat(44),
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  CRON_SECRET: "c".repeat(48),
  AUTH_URL: "https://app.example.com",
  SMTP_URL: "smtps://u:p@smtp.example.com:465",
  EMAIL_FROM: "NicheFlow <no-reply@example.com>",
  SUPPORT_EMAIL: "help@example.com",
  PLATFORM_ADMIN_EMAILS: "ops@example.com",
  LEGAL_COMPANY_NAME: "Example Ltd",
};

describe("checkEnv", () => {
  it("passes a complete production config", () => {
    expect(checkEnv(good)).toEqual({ errors: [], warnings: [] });
  });

  it("refuses placeholders, short secrets and a bad encryption key", () => {
    const r = checkEnv({ ...good, AUTH_SECRET: "replace-me", ENCRYPTION_KEY: "short", CRON_SECRET: "" });
    expect(r.errors.join("\n")).toMatch(/AUTH_SECRET is not set/);
    expect(r.errors.join("\n")).toMatch(/ENCRYPTION_KEY/);
    expect(r.errors.join("\n")).toMatch(/CRON_SECRET/);
    expect(checkEnv({ ...good, AUTH_SECRET: "x".repeat(20) }).errors).toEqual([expect.stringMatching(/at least 32/)]);
  });

  it("needs a public URL in production, only warns in development", () => {
    const noUrl = { ...good, AUTH_URL: undefined };
    expect(checkEnv(noUrl).errors.length).toBeGreaterThan(0);
    expect(checkEnv({ ...noUrl, NODE_ENV: "development" }).errors).toEqual([]);
  });

  it("warns about logged mail, private webhooks and a non-https URL, never echoing secrets", () => {
    const r = checkEnv({ ...good, SMTP_URL: undefined, WEBHOOK_ALLOW_PRIVATE_URLS: "true", AUTH_URL: "http://crm.example.com" });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(3);
    expect(JSON.stringify(r)).not.toContain(good.AUTH_SECRET);
  });

  it("errors when smtp is forced without a URL", () => {
    expect(checkEnv({ ...good, SMTP_URL: undefined, EMAIL_TRANSPORT: "smtp" }).errors).toEqual([expect.stringMatching(/SMTP_URL/)]);
  });
});

describe("clientIp", () => {
  it("takes the address our proxy appended, ignoring what the caller sent", () => {
    expect(clientIp(h({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }), {})).toBe("203.0.113.9");
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 1.1.1.1, 203.0.113.9" }), { TRUSTED_PROXY_HOPS: "2" })).toBe("1.1.1.1");
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.9" }), { TRUSTED_PROXY_HOPS: "3" })).toBe("203.0.113.9");
  });

  it("falls back to X-Real-IP, and ignores headers when exposed directly", () => {
    expect(clientIp(h({ "x-real-ip": "198.51.100.4" }), {})).toBe("198.51.100.4");
    expect(clientIp(h({}), {})).toBe("unknown");
    expect(clientIp(h({ "x-forwarded-for": "1.1.1.1" }), { TRUSTED_PROXY_HOPS: "0" })).toBe("direct");
  });
});

describe("zod 4 migration", () => {
  it("notification email preferences stay a partial record", () => {
    expect(notificationPrefsSchema.safeParse({ email: { "task.due": false } }).success).toBe(true);
  });
});
