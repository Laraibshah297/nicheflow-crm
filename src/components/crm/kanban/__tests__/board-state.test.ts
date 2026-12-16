import { describe, expect, it } from "vitest";
import type { BoardCard, BoardStage } from "@/server/services/deal.service";
import { applyMove, columnTotals, findColumn, forecast, groupByStage, neighbours } from "../board-state";

const stage = (id: string, extra: Partial<BoardStage> = {}): BoardStage => ({
  id, key: id, name: id.toUpperCase(), color: "#000", probability: 50, isWon: false, isLost: false, ...extra,
});
const card = (id: string, stageId: string, value = 100): BoardCard => ({
  id, title: id, value, stageId, status: "OPEN", entity: { id: `e-${id}`, name: id }, owner: null,
  expectedCloseAt: null, customData: {}, incomplete: false, openTasks: 0,
});

const board = {
  stages: [stage("new", { probability: 10 }), stage("work", { probability: 60 }), stage("won", { isWon: true, probability: 100 }), stage("lost", { isLost: true, probability: 0 })],
  deals: [card("a", "new"), card("b", "new"), card("c", "work", 300), card("d", "won", 1000)],
};

describe("board state", () => {
  it("groups cards by stage in order, with empty columns present", () => {
    expect(groupByStage(board)).toEqual({ new: ["a", "b"], work: ["c"], won: ["d"], lost: [] });
  });

  it("finds a card's column or recognises a column id", () => {
    const cols = groupByStage(board);
    expect(findColumn(cols, "c")).toBe("work");
    expect(findColumn(cols, "lost")).toBe("lost");
    expect(findColumn(cols, "nope")).toBeUndefined();
  });

  it("moves a card between neighbours in another column", () => {
    const next = applyMove(board, { dealId: "a", toStageId: "work", beforeId: "c", afterId: null });
    expect(groupByStage(next)).toEqual({ new: ["b"], work: ["c", "a"], won: ["d"], lost: [] });
  });

  it("moves a card to the top of a column", () => {
    const next = applyMove(board, { dealId: "b", toStageId: "work", beforeId: null, afterId: "c" });
    expect(groupByStage(next).work).toEqual(["b", "c"]);
  });

  it("drops into an empty column and sets won/lost status", () => {
    const lost = applyMove(board, { dealId: "c", toStageId: "lost", beforeId: null, afterId: null });
    expect(groupByStage(lost).lost).toEqual(["c"]);
    expect(lost.deals.find((d) => d.id === "c")?.status).toBe("LOST");
    const won = applyMove(board, { dealId: "a", toStageId: "won", beforeId: "d", afterId: null });
    expect(won.deals.find((d) => d.id === "a")?.status).toBe("WON");
  });

  it("reorders within a column without touching others", () => {
    const next = applyMove(board, { dealId: "a", toStageId: "new", beforeId: "b", afterId: null });
    expect(groupByStage(next)).toEqual({ new: ["b", "a"], work: ["c"], won: ["d"], lost: [] });
  });

  it("does not mutate the input", () => {
    const copy = structuredClone(board);
    applyMove(board, { dealId: "a", toStageId: "work", beforeId: "c", afterId: null });
    expect(board).toEqual(copy);
  });

  it("derives neighbours for the move action", () => {
    expect(neighbours(["x", "y", "z"], "y")).toEqual({ beforeId: "x", afterId: "z" });
    expect(neighbours(["x"], "x")).toEqual({ beforeId: null, afterId: null });
    expect(neighbours(["x", "y"], "x")).toEqual({ beforeId: null, afterId: "y" });
  });

  it("totals columns and the weighted forecast", () => {
    expect(columnTotals(board.deals.slice(0, 2))).toEqual({ count: 2, value: 200 });
    // open = 100 + 100 + 300; weighted = 10 + 10 + 180; won = 1000
    expect(forecast(board)).toEqual({ open: 500, weighted: 200, won: 1000 });
  });
});
