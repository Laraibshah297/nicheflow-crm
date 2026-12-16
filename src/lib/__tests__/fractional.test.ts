import { describe, expect, it } from "vitest";
import { MIN_GAP, POSITION_STEP, positionBetween, spacedPositions } from "../fractional";

describe("positionBetween", () => {
  it("handles empty columns and column ends", () => {
    expect(positionBetween(null, null)).toBe(POSITION_STEP);
    expect(positionBetween(null, 1000)).toBe(0);
    expect(positionBetween(3000, null)).toBe(4000);
  });

  it("returns the midpoint between neighbours", () => {
    expect(positionBetween(1000, 2000)).toBe(1500);
    expect(positionBetween(-5, 5)).toBe(0);
  });

  it("asks for re-spacing when neighbours are too close or out of order", () => {
    expect(positionBetween(1, 1 + MIN_GAP)).toBeNull();
    expect(positionBetween(2000, 1000)).toBeNull();
    expect(positionBetween(1000, 1000)).toBeNull();
  });

  it("survives many repeated inserts at the same spot before needing a re-space", () => {
    let lo = 1000;
    const hi = 2000;
    let inserts = 0;
    for (;;) {
      const p = positionBetween(lo, hi);
      if (p === null) break;
      expect(p).toBeGreaterThan(lo);
      expect(p).toBeLessThan(hi);
      lo = p;
      inserts++;
    }
    expect(inserts).toBeGreaterThan(25);
  });

  it("spaces a column evenly", () => {
    expect(spacedPositions(3)).toEqual([1000, 2000, 3000]);
    expect(spacedPositions(0)).toEqual([]);
  });
});
