import { describe, expect, it } from "vitest";
import { NICHE_BLUEPRINTS } from "@/config/niches";
import { resolveDemoValue } from "@/lib/demo-values";
import { can, canAssignRole, hasRole } from "@/lib/rbac";
import { createTranslator } from "@/lib/terminology";

describe("rbac", () => {
  it("ranks roles", () => {
    expect(hasRole("OWNER", "ADMIN")).toBe(true);
    expect(hasRole("STAFF", "MANAGER")).toBe(false);
  });
  it("matches the PRD capability matrix", () => {
    expect(can("STAFF", "records.write")).toBe(true);
    expect(can("STAFF", "records.delete")).toBe(false);
    expect(can("MANAGER", "settings.fields")).toBe(false);
    expect(can("ADMIN", "settings.webhooks")).toBe(true);
    expect(can("ADMIN", "workspace.billing")).toBe(false);
  });
  it("only owners can grant owner", () => {
    expect(canAssignRole("ADMIN", "OWNER")).toBe(false);
    expect(canAssignRole("ADMIN", "MANAGER")).toBe(true);
    expect(canAssignRole("OWNER", "OWNER")).toBe(true);
  });
});

describe("terminology", () => {
  it("translates generic terms into niche language", () => {
    const t = createTranslator(NICHE_BLUEPRINTS.garage.terminology);
    expect(t("entity.plural")).toBe("Vehicles");
    expect(t("deal.singular", { case: "lower" })).toBe("job card");
    expect(t.action("add", "deal")).toBe("Add Job Card");
    expect(t.empty("entity")).toBe("No vehicles yet");
  });
});

describe("demo values", () => {
  it("resolves relative date tokens", () => {
    const now = new Date("2026-12-15T10:00:00Z");
    expect(resolveDemoValue("@+14d", now)).toBe("2026-12-29");
    expect(resolveDemoValue("@-15d", now)).toBe("2026-11-30");
    expect(resolveDemoValue("hello", now)).toBe("hello");
  });
});
