/**
 * Fractional ordering for Kanban cards (docs/02 §8, decision 5): a moved card gets a position
 * strictly between its new neighbours, so a move writes one row instead of re-indexing a column.
 */
export const POSITION_STEP = 1000;

/** Below this gap, doubles stop being reliably distinct; the column is re-spaced first. */
export const MIN_GAP = 1e-6;

/**
 * Position between two neighbours (either may be missing: top or bottom of the column).
 * Returns null when the neighbours are too close (or out of order, i.e. stale), meaning
 * the caller should re-space the column and try again.
 */
export function positionBetween(before: number | null | undefined, after: number | null | undefined): number | null {
  const hasBefore = typeof before === "number" && Number.isFinite(before);
  const hasAfter = typeof after === "number" && Number.isFinite(after);
  if (!hasBefore && !hasAfter) return POSITION_STEP;
  if (!hasBefore) return (after as number) - POSITION_STEP;
  if (!hasAfter) return (before as number) + POSITION_STEP;
  const a = before as number;
  const b = after as number;
  if (b - a < MIN_GAP * 2) return null;
  return a + (b - a) / 2;
}

/** Evenly spaced positions for re-spacing a column of `n` cards. */
export function spacedPositions(n: number): number[] {
  return Array.from({ length: n }, (_, i) => (i + 1) * POSITION_STEP);
}
