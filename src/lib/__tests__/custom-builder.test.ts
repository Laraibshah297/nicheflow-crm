import { describe, expect, it } from "vitest";
import { getBlueprint, nicheList } from "@/config/niches";
import { buildBlueprint, draftFromBlueprint, keyFromLabel, kpiCatalogue, parseImportedBlueprint } from "../custom-builder";
import { validateBlueprint } from "../validation/blueprint";

describe("custom niche builder", () => {
  it("builds a valid blueprint from every niche unchanged", () => {
    for (const bp of nicheList()) {
      const r = buildBlueprint(draftFromBlueprint(bp), bp);
      expect(r.errors, bp.key).toEqual([]);
      expect(r.dropped, bp.key).toEqual([]);
      expect(r.blueprint.key).toBe("custom");
      expect(validateBlueprint(r.blueprint)).toEqual([]);
    }
  });

  it("drops KPIs and automations an edit broke, and keeps the rest", () => {
    const dental = getBlueprint("dental");
    const d = draftFromBlueprint(dental);
    const refByKpi = dental.kpis.flatMap((k) => JSON.stringify(k.metric).match(/"stageKeys":\["([a-z_]+)"/)?.[1] ?? []);
    const victim = d.stages.find((s) => !s.outcome && refByKpi.includes(s.key)) ?? d.stages.find((s) => !s.outcome)!;
    d.stages = d.stages.filter((s) => s !== victim);
    d.fields = d.fields.filter((f) => f.target !== "DEAL");
    const r = buildBlueprint(d, dental);
    expect(r.errors).toEqual([]);
    expect(validateBlueprint(r.blueprint)).toEqual([]);
    expect(r.blueprint.pipelines[0].stages.some((s) => s.key === victim.key)).toBe(false);
  });

  it("reports what the user must fix", () => {
    const d = draftFromBlueprint(getBlueprint("custom"));
    d.stages = d.stages.map((s) => ({ ...s, outcome: null }));
    d.fields.push({ key: "plan", label: "Plan", type: "select", target: "ENTITY", required: false, options: [] });
    const r = buildBlueprint(d, getBlueprint("custom"));
    expect(r.errors).toEqual(expect.arrayContaining(["Mark exactly one stage as Won", "Mark exactly one stage as Lost", "Field 1: add at least one option"]));
  });

  it("catalogue KPIs follow the draft's words and stages", () => {
    const d = draftFromBlueprint(getBlueprint("garage"));
    const cat = kpiCatalogue(d);
    expect(cat.find((k) => k.key === "open_deals")?.label).toBe(`Open ${d.terminology.deal.plural}`);
    const blank = draftFromBlueprint(getBlueprint("custom"));
    blank.kpis = cat.map((k) => k.key).filter((k) => !blank.kpis.includes(k)).slice(0, 8);
    expect(buildBlueprint(blank, getBlueprint("custom")).errors).toEqual([]);
  });

  it("round-trips through JSON import and makes unique snake_case keys", () => {
    const built = buildBlueprint(draftFromBlueprint(getBlueprint("law")), getBlueprint("law")).blueprint;
    const parsed = parseImportedBlueprint(JSON.parse(JSON.stringify({ ...built, demo: undefined })));
    expect("blueprint" in parsed && parsed.blueprint.key).toBe("custom");
    expect(parseImportedBlueprint({ name: "x" })).toHaveProperty("errors");
    expect(keyFromLabel("Insurance Provider", ["insurance_provider"])).toBe("insurance_provider_2");
    expect(keyFromLabel("2nd visit", [])).toBe("item_2nd_visit");
  });
});
