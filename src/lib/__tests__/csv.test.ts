import { describe, expect, it } from "vitest";
import { csvCell, csvFilename, csvRow, customCell, uniqueHeaders } from "../csv";

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('Ali "Al" Khan, Jr.')).toBe('"Ali ""Al"" Khan, Jr."');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvRow(["a", 1, null, true])).toBe("a,1,,true\r\n");
  });

  it("neutralises spreadsheet formulas but keeps plain negative numbers", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+92 300 1234567")).toBe("'+92 300 1234567");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell(-3)).toBe("-3");
  });

  it("formats custom values, unique headers and filenames", () => {
    expect(customCell(["a", "b"])).toBe("a; b");
    expect(customCell({ x: 1 })).toBe('{"x":1}');
    expect(uniqueHeaders([{ label: "Phone", key: "alt_phone" }, { label: "Plan", key: "plan" }], ["Name", "Phone"])).toEqual(["Phone (alt_phone)", "Plan"]);
    expect(csvFilename(["smile-dental", "Treatment Plans"], "2026-12-16")).toBe("smile-dental-treatment-plans-2026-12-16.csv");
  });
});
