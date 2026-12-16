import { describe, expect, it } from "vitest";
import { csvRow, parseCsv } from "@/lib/csv";
import { coerceValue, guessMapping, mappingProblems, mapRow, parseDate, type ImportField } from "@/lib/import";

const fields: ImportField[] = [
  { key: "date_of_birth", label: "Date of Birth", type: "date", options: [], required: false },
  { key: "gender", label: "Gender", type: "select", options: ["Female", "Male"], required: false },
  { key: "alerts", label: "Medical Alerts", type: "multiselect", options: ["Diabetes", "Latex allergy"], required: false },
  { key: "balance", label: "Balance", type: "currency", options: [], required: false },
  { key: "vip", label: "VIP", type: "boolean", options: [], required: false },
  { key: "policy", label: "Policy Number", type: "text", options: [], required: true },
];

describe("parseCsv", () => {
  it("handles quotes, embedded newlines, CRLF, BOM and blank lines", () => {
    const text = '﻿Name,Notes,Phone\r\n"Ali, Khan","said ""hi""\nthen left",0300\r\n\r\nSara,,\n';
    const { rows, delimiter } = parseCsv(text);
    expect(delimiter).toBe(",");
    expect(rows).toEqual([["Name", "Notes", "Phone"], ["Ali, Khan", 'said "hi"\nthen left', "0300"], ["Sara", "", ""]]);
  });

  it("detects ; and tab delimiters", () => {
    expect(parseCsv("a;b;c\n1;2;3").rows[1]).toEqual(["1", "2", "3"]);
    expect(parseCsv("a\tb\n1\t2").delimiter).toBe("\t");
  });

  it("round-trips our own export (formula guard undone)", () => {
    const out = csvRow(["=SUM(A1, B1)", "+923001112233", "-12.50", "plain"]);
    expect(parseCsv(out).rows[0]).toEqual(["=SUM(A1, B1)", "+923001112233", "-12.50", "plain"]);
  });

  it("caps rows", () => {
    const r = parseCsv("h\n1\n2\n3\n", { maxRows: 2 });
    expect(r.truncated).toBe(true);
    expect(r.rows).toHaveLength(2);
  });
});

describe("import mapping", () => {
  it("guesses columns from headers, field labels and the workspace's word", () => {
    const m = guessMapping(["Patient Name", "E-mail", "Mobile", "DOB", "Date of Birth", "gender", "Unknown"], fields, ["Patient", "Patients"]);
    expect(m).toEqual(["name", "email", "phone", "", "custom.date_of_birth", "custom.gender", ""]);
    expect(guessMapping(["First Name", "Surname", "Owner"], fields)).toEqual(["first_name", "last_name", "owner"]);
  });

  it("coerces values by type", () => {
    const f = (k: string) => fields.find((x) => x.key === k)!;
    expect(coerceValue(f("balance"), "Rs 1,250.50", "ymd")).toEqual({ value: 1250.5 });
    expect(coerceValue(f("balance"), "1.250,50", "ymd")).toEqual({ value: 1250.5 });
    expect(coerceValue(f("balance"), "12,5", "ymd")).toEqual({ value: 12.5 });
    expect(coerceValue(f("balance"), "1,250", "ymd")).toEqual({ value: 1250 });
    expect(coerceValue(f("vip"), "Yes", "ymd")).toEqual({ value: true });
    expect("error" in coerceValue(f("vip"), "maybe", "ymd")).toBe(true);
    expect(coerceValue(f("gender"), "female", "ymd")).toEqual({ value: "Female" });
    expect("error" in coerceValue(f("gender"), "Robot", "ymd")).toBe(true);
    expect(coerceValue(f("alerts"), "diabetes; Latex allergy", "ymd")).toEqual({ value: ["Diabetes", "Latex allergy"] });
    expect(coerceValue(f("date_of_birth"), "", "ymd")).toEqual({ value: null });
  });

  it("parses dates in the chosen order and rejects impossible ones", () => {
    expect(parseDate("2027-01-31", "dmy")).toBe("2027-01-31");
    expect(parseDate("31/01/2027", "dmy")).toBe("2027-01-31");
    expect(parseDate("01/31/2027", "mdy")).toBe("2027-01-31");
    expect(parseDate("31/01/2027", "mdy")).toBeNull();
    expect(parseDate("2027-02-30", "ymd")).toBeNull();
    expect(parseDate("5.3.99", "dmy")).toBe("1999-03-05");
  });

  it("maps a row: first+last name, tags, kind, required fields", () => {
    const mapping = ["first_name", "last_name", "email", "tags", "kind", "custom.policy", "custom.vip"] as const;
    const ok = mapRow(["Ana", "Khan", "ANA@X.PK", "vip; new, vip", "Company", "P-1", "no"], [...mapping], fields, "ymd");
    expect(ok).toMatchObject({ name: "Ana Khan", email: "ana@x.pk", tags: ["vip", "new"], kind: "ORGANIZATION", customData: { policy: "P-1", vip: false }, errors: [] });
    const bad = mapRow(["", "", "", "", "", "", "perhaps"], [...mapping], fields, "ymd");
    expect(bad.errors).toEqual(expect.arrayContaining(["Name is missing", "Policy Number is required", 'VIP: use yes or no, not "perhaps"']));
  });

  it("explains mapping problems", () => {
    expect(mappingProblems(["email", "email"], fields)).toEqual([
      "Choose the column that holds the name.",
      "Two columns are mapped to Email.",
      "Policy Number is required: map a column to it.",
    ]);
    expect(mappingProblems(["name", "custom.policy"], fields)).toEqual([]);
  });
});
