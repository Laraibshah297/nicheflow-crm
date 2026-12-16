import type { Board, BoardCard, BoardStage } from "@/server/services/deal.service";

/**
 * Pure board state helpers (unit-tested). The board's `deals` array is in global position order;
 * grouping by stage keeps that order, so inserting next to a neighbour in the array is enough to
 * place a card in its column.
 */

export type Columns = Record<string, string[]>;
export type MoveVars = { dealId: string; toStageId: string; beforeId: string | null; afterId: string | null };

export function groupByStage(board: Pick<Board, "stages" | "deals">): Columns {
  const cols: Columns = Object.fromEntries(board.stages.map((s) => [s.id, [] as string[]]));
  for (const d of board.deals) cols[d.stageId]?.push(d.id);
  return cols;
}

/** The column a dnd-kit id belongs to: a column id itself, or the column holding that card. */
export function findColumn(cols: Columns, id: string): string | undefined {
  if (id in cols) return id;
  return Object.keys(cols).find((k) => cols[k].includes(id));
}

const statusFor = (stage: BoardStage | undefined): BoardCard["status"] => (stage?.isWon ? "WON" : stage?.isLost ? "LOST" : "OPEN");

/** Optimistic move: what the server will do, applied to the cached board. */
export function applyMove<B extends Pick<Board, "stages" | "deals">>(board: B, v: MoveVars): B {
  const card = board.deals.find((d) => d.id === v.dealId);
  if (!card) return board;
  const moved: BoardCard = { ...card, stageId: v.toStageId, status: statusFor(board.stages.find((s) => s.id === v.toStageId)) };
  const rest = board.deals.filter((d) => d.id !== v.dealId);
  let at = rest.length;
  const b = v.beforeId ? rest.findIndex((d) => d.id === v.beforeId) : -1;
  const a = v.afterId ? rest.findIndex((d) => d.id === v.afterId) : -1;
  if (b >= 0) at = b + 1;
  else if (a >= 0) at = a;
  else {
    // No neighbours in the column: put it after the last card of any earlier column's ordering.
    const lastInTarget = rest.map((d) => d.stageId).lastIndexOf(v.toStageId);
    at = lastInTarget >= 0 ? lastInTarget + 1 : rest.length;
  }
  return { ...board, deals: [...rest.slice(0, at), moved, ...rest.slice(at)] };
}

/** Neighbours of `id` in its final column, as the move action expects them. */
export function neighbours(column: string[], id: string): { beforeId: string | null; afterId: string | null } {
  const i = column.indexOf(id);
  return { beforeId: i > 0 ? column[i - 1] : null, afterId: i >= 0 && i < column.length - 1 ? column[i + 1] : null };
}

export function columnTotals(cards: Pick<BoardCard, "value">[]) {
  return { count: cards.length, value: cards.reduce((s, c) => s + c.value, 0) };
}

/** Open pipeline value and probability-weighted forecast (won/lost columns excluded). */
export function forecast(board: Pick<Board, "stages" | "deals">) {
  const stage = new Map(board.stages.map((s) => [s.id, s]));
  let open = 0;
  let weighted = 0;
  let won = 0;
  for (const d of board.deals) {
    const s = stage.get(d.stageId);
    if (!s) continue;
    if (s.isWon) won += d.value;
    else if (!s.isLost) {
      open += d.value;
      weighted += (d.value * s.probability) / 100;
    }
  }
  return { open, weighted, won };
}
