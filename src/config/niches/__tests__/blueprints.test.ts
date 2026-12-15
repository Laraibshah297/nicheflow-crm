import { icons } from "lucide-react";
import { describe, expect, it } from "vitest";
import { NICHE_BLUEPRINTS, nicheList } from "@/config/niches";
import { validateBlueprint } from "@/lib/validation/blueprint";
import { NICHE_KEYS } from "@/types/blueprint";

describe("niche blueprint registry", () => {
  it("registers every NicheKey exactly once, under its own key", () => {
    expect(Object.keys(NICHE_BLUEPRINTS).sort()).toEqual([...NICHE_KEYS].sort());
    for (const [key, bp] of Object.entries(NICHE_BLUEPRINTS)) expect(bp.key).toBe(key);
  });

  it.each(nicheList().map((b) => [b.key, b] as const))("%s blueprint is valid", (_key, bp) => {
    expect(validateBlueprint(bp)).toEqual([]);
  });

  it.each(nicheList().filter((b) => b.key !== "custom").map((b) => [b.key, b] as const))(
    "%s has niche fields, ≥4 KPIs, automations and demo data",
    (_key, bp) => {
      expect(bp.fields.length).toBeGreaterThan(5);
      expect(bp.kpis.length).toBeGreaterThanOrEqual(4);
      expect(bp.automations.length).toBeGreaterThan(0);
      expect(bp.demo.entities.length).toBeGreaterThanOrEqual(3);
    },
  );

  it("uses only icon names that exist in lucide-react", () => {
    const missing = nicheList().flatMap((b) =>
      [b.icon, ...b.kpis.map((k) => k.icon)].filter((n): n is string => !!n && !(n in icons)).map((n) => `${b.key}:${n}`),
    );
    expect(missing).toEqual([]);
  });

  it("rejects a broken blueprint with useful messages", () => {
    const broken = structuredClone(NICHE_BLUEPRINTS.dental);
    broken.pipelines[0].stages = broken.pipelines[0].stages.filter((s) => !s.isWon);
    broken.kpis[0] = { ...broken.kpis[0], metric: { kind: "count", source: "deal", where: { stageKeys: ["nope"] } } };
    const errors = validateBlueprint(broken);
    expect(errors).toContain("pipeline treatment: needs exactly one won stage");
    expect(errors.some((e) => e.includes('unknown stage "nope"'))).toBe(true);
  });
});
