import { describe, expect, it } from "vitest";
import { isPlanKey, PLANS, plansWith } from "@/config/plans";
import { checkEnv } from "@/lib/env";
import { effectivePlan, featureMessage, limitMessage, monthStart, room } from "@/lib/plan";
import { operatorEmails } from "@/server/services/operator.service";

const NOW = new Date("2026-03-15T12:00:00Z");
const DAY = 86_400_000;

describe("effectivePlan", () => {
  it("treats unknown and free plans as Free", () => {
    expect(effectivePlan({ plan: "free", planUntil: null, planTrial: false }, NOW)).toMatchObject({ status: "free", assigned: "free", daysLeft: null });
    expect(effectivePlan({ plan: "gold", planUntil: null, planTrial: false }, NOW).plan.key).toBe("free");
  });

  it("gives a running trial its plan and counts days left (rounded up)", () => {
    const p = effectivePlan({ plan: "pro", planUntil: new Date(NOW.getTime() + 2.5 * DAY), planTrial: true }, NOW);
    expect(p).toMatchObject({ status: "trial", assigned: "pro", daysLeft: 3 });
    expect(p.plan.key).toBe("pro");
  });

  it("drops to Free once the end date passes, keeping what was assigned", () => {
    const ended = effectivePlan({ plan: "pro", planUntil: NOW, planTrial: true }, NOW);
    expect(ended).toMatchObject({ status: "trial_ended", assigned: "pro", daysLeft: 0 });
    expect(ended.plan.key).toBe("free");
    expect(effectivePlan({ plan: "business", planUntil: new Date(NOW.getTime() - 1), planTrial: false }, NOW)).toMatchObject({ status: "expired" });
  });

  it("a paid plan without an end date never expires", () => {
    expect(effectivePlan({ plan: "business", planUntil: null, planTrial: false }, NOW)).toMatchObject({ status: "active", daysLeft: null });
  });
});

describe("limits and features", () => {
  it("room never goes negative", () => {
    expect(room(PLANS.free, "members", 1)).toBe(1);
    expect(room(PLANS.free, "members", 5)).toBe(0);
  });

  it("explains limits and features in plain words", () => {
    expect(limitMessage(PLANS.free, "records")).toBe("The Free plan includes 500 records. Upgrade in Settings → Plan & usage to add more.");
    expect(featureMessage(PLANS.free, "Webhooks")).toContain("Webhooks aren't included in the Free plan");
    expect(featureMessage(PLANS.free, "REST API")).toContain("REST API isn't included");
  });

  it("plans are ordered by size and only paid plans include paid features", () => {
    expect(PLANS.free.limits.members).toBeLessThan(PLANS.pro.limits.members);
    expect(PLANS.pro.limits.records).toBeLessThan(PLANS.business.limits.records);
    expect(plansWith("bookingReminders")).toEqual(["pro", "business"]);
    expect(plansWith("prioritySupport")).toEqual(["business"]);
    expect(isPlanKey("pro")).toBe(true);
    expect(isPlanKey("enterprise")).toBe(false);
  });

  it("the booking allowance window starts on the 1st (UTC)", () => {
    expect(monthStart(new Date("2026-03-01T00:30:00+05:00")).toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(monthStart(NOW).toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });
});

describe("operator config", () => {
  it("parses PLATFORM_ADMIN_EMAILS case-insensitively", () => {
    expect(operatorEmails({ PLATFORM_ADMIN_EMAILS: " A@x.com, ,b@Y.com " })).toEqual(["a@x.com", "b@y.com"]);
    expect(operatorEmails({})).toEqual([]);
  });

  it("warns in production when nobody can set plans", () => {
    const base = { NODE_ENV: "production" };
    expect(checkEnv(base, true).warnings.some((w) => w.includes("PLATFORM_ADMIN_EMAILS"))).toBe(true);
    expect(checkEnv({ ...base, PLATFORM_ADMIN_EMAILS: "a@x.com" }, true).warnings.some((w) => w.includes("PLATFORM_ADMIN_EMAILS"))).toBe(false);
  });
});
