import { describe, expect, it } from "vitest";
import { parseCustomFilters, type FilterableDef } from "@/lib/custom-filters";

const defs: FilterableDef[] = [
  { key: "insurance_provider", label: "Insurance", type: "select", options: ["Jubilee", "None"], filterable: true },
  { key: "medical_alerts", label: "Alerts", type: "multiselect", options: ["Diabetes"], filterable: true },
  { key: "next_recall_date", label: "Recall", type: "date", filterable: true },
  { key: "covered", label: "Covered", type: "boolean", filterable: true },
  { key: "dentist", label: "Dentist", type: "text", filterable: true },
  { key: "ltv", label: "LTV", type: "currency", filterable: true },
  { key: "secret_notes", label: "Notes", type: "text", filterable: false },
];

describe("parseCustomFilters", () => {
  it("maps each field type to the right operator", () => {
    expect(
      parseCustomFilters(
        {
          "f.insurance_provider": "Jubilee",
          "f.medical_alerts": "Diabetes",
          "f.next_recall_date.lte": "2027-01-31",
          "f.covered": "true",
          "f.dentist": "ayesha",
          "f.ltv.gte": "500",
          q: "ali",
        },
        defs,
      ),
    ).toEqual([
      { key: "insurance_provider", op: "eq", value: "Jubilee" },
      { key: "medical_alerts", op: "contains", value: "Diabetes" },
      { key: "next_recall_date", op: "lte", value: "2027-01-31" },
      { key: "covered", op: "eq", value: true },
      { key: "dentist", op: "icontains", value: "ayesha" },
      { key: "ltv", op: "gte", value: 500 },
    ]);
  });

  it("drops unknown, non-filterable, invalid-option and malformed values", () => {
    expect(
      parseCustomFilters(
        {
          "f.hacker'); DROP TABLE": "x",
          "f.secret_notes": "x",
          "f.insurance_provider": "NotAnOption",
          "f.next_recall_date.gte": "tomorrow",
          "f.ltv.gte": "abc",
          "f.covered": "maybe",
          "f.dentist.lte": "z",
        },
        defs,
      ),
    ).toEqual([]);
  });
});

import { diff } from "@/server/services/audit.service";
describe("audit diff", () => {
  it("ignores missing-vs-null and redacts secrets", () => {
    expect(diff({ a: 1, b: undefined }, { a: 2, b: null, c: null })).toEqual({ a: [1, 2] });
    expect(diff({ secretEnc: "x" }, { secretEnc: "y" })).toEqual({ secretEnc: ["[redacted]", "[redacted]"] });
  });
});
