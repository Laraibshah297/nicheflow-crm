import { describe, expect, it } from "vitest";
import { buildCustomDataSchema, type FieldDefinitionLike } from "@/lib/custom-fields";

const defs: FieldDefinitionLike[] = [
  { key: "treatment_type", label: "Treatment Type", type: "select", required: true, options: ["Implant", "Crown"] },
  { key: "tooth_numbers", label: "Tooth Numbers", type: "text", validation: { pattern: "^[1-8][1-8](,\\s*[1-8][1-8])*$", patternMessage: "Use FDI" } },
  { key: "sessions", label: "Sessions", type: "number", validation: { min: 1, max: 10 } },
  { key: "fee", label: "Fee", type: "currency" },
  { key: "next_recall", label: "Next Recall", type: "date" },
  { key: "covered", label: "Covered", type: "boolean" },
  { key: "alerts", label: "Alerts", type: "multiselect", options: ["Diabetes", "Pregnancy"] },
  { key: "old_field", label: "Old", type: "text", archivedAt: new Date() },
];
const schema = buildCustomDataSchema(defs);

describe("buildCustomDataSchema", () => {
  it("accepts valid data, coerces numbers/booleans, rounds currency, strips unknown keys", () => {
    const r = schema.parse({
      treatment_type: "Implant", tooth_numbers: "36, 37", sessions: "3", fee: "1999.999",
      next_recall: "2027-01-31", covered: "true", alerts: ["Diabetes"], hacker_key: "x", old_field: "y",
    });
    expect(r).toEqual({
      treatment_type: "Implant", tooth_numbers: "36, 37", sessions: 3, fee: 2000,
      next_recall: "2027-01-31", covered: true, alerts: ["Diabetes"],
    });
  });

  it("enforces required, options, ranges, patterns and date format", () => {
    const r = schema.safeParse({ treatment_type: "Bogus", tooth_numbers: "99", sessions: 0, next_recall: "31/01/2027", alerts: ["Nope"] });
    expect(r.success).toBe(false);
    const paths = r.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["treatment_type", "tooth_numbers", "sessions", "next_recall", "alerts.0"]));
    expect(r.error!.issues.find((i) => i.path[0] === "tooth_numbers")?.message).toBe("Use FDI");
  });

  it("treats empty optional values as null and empty required values as missing", () => {
    expect(schema.safeParse({ treatment_type: "" }).success).toBe(false);
    expect(schema.parse({ treatment_type: "Crown", fee: "", alerts: [] })).toMatchObject({ fee: null, alerts: null });
  });
});
