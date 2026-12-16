"use client";

import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, PointerSensor, useDroppable, useSensor, useSensors,
  type Announcements, type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Plus, TriangleAlert, X, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { moveDealStageAction, quickAddDealAction } from "@/server/actions/deal.actions";
import type { Board, BoardCard, BoardStage } from "@/server/services/deal.service";
import { useDrawerUrl } from "../record-panels";
import { applyMove, columnTotals, findColumn, forecast, groupByStage, neighbours, type Columns, type MoveVars } from "./board-state";
import { DealCardBody, SortableDealCard } from "./deal-card";

type Toast = { id: number; message: string; tone: "error" | "info" };

export const boardKey = (slug: string, query: string) => ["board", slug, query] as const;

/**
 * Kanban board (docs/02 §4). Server-rendered board → TanStack Query cache (initialData);
 * drops update the cache optimistically, call `moveDealStageAction`, roll back with a toast on
 * failure and refetch on settle. Column totals are derived from the cache, so they move instantly.
 */
export function KanbanBoard({ initial, query }: { initial: Board; query: string }) {
  const { workspace, t, formatMoney } = useNiche();
  const nav = useDrawerUrl();
  const qc = useQueryClient();
  const key = useMemo(() => boardKey(workspace.slug, query), [workspace.slug, query]);
  const mutating = useIsMutating({ mutationKey: ["move", workspace.slug] });

  const { data: board = initial, isFetching } = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/w/${workspace.slug}/board?${query}`, { signal, credentials: "same-origin" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Couldn't load the board");
      return (await res.json()) as Board;
    },
    initialData: initial,
    initialDataUpdatedAt: initial.generatedAt,
  });

  // A newer server render (e.g. after a drawer edit revalidated the page) wins over the cache,
  // unless a move is in flight — then the settle refetch brings the authoritative state.
  useEffect(() => {
    const cached = qc.getQueryData<Board>(key);
    if (mutating === 0 && cached && initial.generatedAt > cached.generatedAt) qc.setQueryData(key, initial);
  }, [initial, key, mutating, qc]);

  const [toasts, setToasts] = useState<Toast[]>([]);
  const toast = (message: string, tone: Toast["tone"] = "error") => {
    const id = Date.now() + Math.random();
    setToasts((xs) => [...xs, { id, message, tone }]);
    setTimeout(() => setToasts((xs) => xs.filter((x) => x.id !== id)), 6000);
  };

  /** Board as it was before the pending optimistic move (restored if the server rejects it). */
  const snapshot = useRef<Board | undefined>(undefined);
  const move = useMutation({
    mutationKey: ["move", workspace.slug],
    mutationFn: async (v: MoveVars) => {
      const res = await moveDealStageAction(workspace.slug, v).catch(() => {
        throw new Error("the connection failed. Check your network and try again.");
      });
      if (!res.ok) throw new Error(res.error);
      return res.data;
    },
    onMutate: () => ({ previous: snapshot.current }),
    onError: (err, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous);
      toast(`Couldn't move the ${t("deal.singular", { case: "lower" })}: ${err.message}`);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["board", workspace.slug] }),
  });
  // ---- drag state -------------------------------------------------------------------------
  const serverColumns = useMemo(() => groupByStage(board), [board]);
  const [dragColumns, setDragColumns] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const origin = useRef<{ stageId: string; index: number } | null>(null);
  const columns = dragColumns ?? serverColumns;
  const cards = useMemo(() => new Map(board.deals.map((d) => [d.id, d])), [board.deals]);
  const stageById = useMemo(() => new Map(board.stages.map((s) => [s.id, s])), [board.stages]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  function onDragStart(e: DragStartEvent) {
    const id = String(e.active.id);
    const stageId = findColumn(serverColumns, id);
    if (!stageId) return;
    origin.current = { stageId, index: serverColumns[stageId].indexOf(id) };
    setActiveId(id);
    setDragColumns(structuredClone(serverColumns));
  }

  /** Cross-column: move the card into the hovered column as soon as it's over it. */
  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    setDragColumns((cols) => {
      if (!cols) return cols;
      const id = String(active.id);
      const from = findColumn(cols, id);
      const to = findColumn(cols, String(over.id));
      if (!from || !to || from === to) return cols;
      const target = cols[to];
      const overIndex = target.indexOf(String(over.id));
      const index = overIndex >= 0 ? overIndex : target.length;
      return {
        ...cols,
        [from]: cols[from].filter((x) => x !== id),
        [to]: [...target.slice(0, index), id, ...target.slice(index)],
      };
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const id = String(active.id);
    const cols = dragColumns;
    const start = origin.current;
    reset();
    if (!over || !cols || !start) return;

    const to = findColumn(cols, String(over.id));
    if (!to) return;
    let column = cols[to];
    const overIndex = column.indexOf(String(over.id));
    const activeIndex = column.indexOf(id);
    if (overIndex >= 0 && activeIndex >= 0 && overIndex !== activeIndex) column = arrayMove(column, activeIndex, overIndex);
    if (to === start.stageId && column.indexOf(id) === start.index) return; // dropped where it started

    const vars: MoveVars = { dealId: id, toStageId: to, ...neighbours(column, id) };
    // Optimistic update happens synchronously so the card never flashes back to its old column.
    void qc.cancelQueries({ queryKey: key }, { revert: false, silent: true });
    snapshot.current = qc.getQueryData<Board>(key);
    qc.setQueryData<Board>(key, (b) => (b ? applyMove(b, vars) : b));
    move.mutate(vars);
  }

  function reset() {
    setActiveId(null);
    setDragColumns(null);
    origin.current = null;
  }

  const stageName = (overId: string | number | undefined) => {
    if (overId === undefined) return "";
    const stageId = findColumn(columns, String(overId));
    return stageId ? (stageById.get(stageId)?.name ?? "") : "";
  };
  const titleOf = (id: string | number) => cards.get(String(id))?.title ?? "card";
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${titleOf(active.id)} is over ${stageName(over.id)}.` : `${titleOf(active.id)} is not over a column.`),
    onDragEnd: ({ active, over }) => (over ? `Dropped ${titleOf(active.id)} in ${stageName(over.id)}.` : `${titleOf(active.id)} was dropped.`),
    onDragCancel: ({ active }) => `Moving ${titleOf(active.id)} was cancelled.`,
  };

  const totals = forecast(board);
  const active = activeId ? cards.get(activeId) : undefined;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-muted-foreground" aria-live="polite">
        <span>Open: <strong className="text-foreground tabular-nums">{formatMoney(totals.open)}</strong></span>
        <span title="Sum of value × stage probability">Weighted: <strong className="text-foreground tabular-nums">{formatMoney(totals.weighted)}</strong></span>
        <span>Won: <strong className="text-foreground tabular-nums">{formatMoney(totals.won)}</strong></span>
        {(isFetching || mutating > 0) && <Loader2 className="size-4 animate-spin" aria-label="Syncing" />}
      </div>

      {board.truncated && (
        <p className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <TriangleAlert className="size-4 text-amber-500" /> Showing the first {board.deals.length} cards. Use search or filters to narrow the board.
        </p>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={reset}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable: "To move a card, press Space. Use the arrow keys to move between columns and positions, Space to drop, Escape to cancel. Press Enter to open it.",
          },
        }}
      >
        <div className="relative -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8" role="list" aria-label={`${board.pipeline.name} board`}>
          {board.stages.map((s) => (
            <Column
              key={s.id}
              stage={s}
              cards={(columns[s.id] ?? []).map((id) => cards.get(id)).filter((c): c is BoardCard => Boolean(c))}
              onOpen={nav.open}
              onAdded={(msg) => {
                toast(msg, "info");
                void qc.invalidateQueries({ queryKey: ["board", workspace.slug] });
              }}
            />
          ))}
        </div>
        <DragOverlay dropAnimation={null}>{active ? <DealCardBody card={active} overlay /> : null}</DragOverlay>
      </DndContext>

      <div className="pointer-events-none fixed right-4 bottom-4 z-50 grid w-80 gap-2" role="status" aria-live="assertive" aria-label="Notifications">
        {toasts.map((x) => (
          <div
            key={x.id}
            className={cn(
              "pointer-events-auto flex items-start gap-2 rounded-lg border bg-popover p-3 text-sm shadow-lg",
              x.tone === "error" && "border-destructive/50",
            )}
          >
            {x.tone === "error" ? <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />}
            <span className="flex-1">{x.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setToasts((xs) => xs.filter((y) => y.id !== x.id))}>
              <X className="size-4 text-muted-foreground" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function Column({
  stage,
  cards,
  onOpen,
  onAdded,
}: {
  stage: BoardStage;
  cards: BoardCard[];
  onOpen: (id: string) => void;
  onAdded: (message: string) => void;
}) {
  const { formatMoney } = useNiche();
  const { setNodeRef, isOver } = useDroppable({ id: stage.id, data: { type: "column" } });
  const { count, value } = columnTotals(cards);
  const headingId = `col-${stage.id}`;

  return (
    <section
      role="listitem"
      aria-labelledby={headingId}
      className={cn("flex w-72 shrink-0 snap-start flex-col rounded-xl border bg-secondary/30", isOver && "border-primary/60")}
    >
      <header className="grid gap-1 border-b px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: stage.color }} />
          <h2 id={headingId} className="min-w-0 flex-1 truncate text-sm font-semibold">{stage.name}</h2>
          {stage.isWon && <CheckCircle2 className="size-4 text-primary" aria-label="Won stage" />}
          {stage.isLost && <XCircle className="size-4 text-muted-foreground" aria-label="Lost stage" />}
          <span className="rounded-full bg-background px-2 text-xs tabular-nums" data-testid="column-count">{count}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          <span className="tabular-nums" data-testid="column-total">{formatMoney(value)}</span>
          {!stage.isWon && !stage.isLost && <> · {stage.probability}%</>}
        </p>
      </header>
      <SortableContext id={stage.id} items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-24 flex-1 flex-col gap-2 p-2" aria-label={`${stage.name} cards`}>
          {cards.map((c) => <SortableDealCard key={c.id} card={c} onOpen={onOpen} />)}
          {cards.length === 0 && <li className="grid flex-1 place-items-center rounded-lg border border-dashed p-4 text-xs text-muted-foreground">Drop here</li>}
        </ul>
      </SortableContext>
      <QuickAdd stage={stage} onAdded={onAdded} />
    </section>
  );
}

/** "Just name + phone" card creation in any column (PRD §6). */
function QuickAdd({ stage, onAdded }: { stage: BoardStage; onAdded: (message: string) => void }) {
  const { t, workspace } = useNiche();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <Button variant="ghost" size="sm" className="m-2 mt-0 justify-start text-muted-foreground" onClick={() => setOpen(true)}>
        <Plus /> Quick add
      </Button>
    );
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await quickAddDealAction(workspace.slug, { stageId: stage.id, name, phone, value });
      if (!res.ok) {
        setError(Object.values(res.fieldErrors ?? {})[0]?.[0] ?? res.error);
        return;
      }
      onAdded(
        res.data.reusedEntity
          ? `Added to existing ${t("entity.singular", { case: "lower" })} with that phone.`
          : `${t("deal.singular")} added to ${stage.name}.`,
      );
      setName("");
      setPhone("");
      setValue("");
      setOpen(false);
    });
  }

  return (
    <form onSubmit={submit} className="m-2 mt-0 grid gap-2 rounded-lg border bg-card p-2" aria-label={`Quick add to ${stage.name}`}>
      <Input autoFocus aria-label="Name" placeholder={`${t("entity.singular")} name`} value={name} onChange={(e) => setName(e.target.value)} className="h-8" />
      <div className="flex gap-2">
        <Input aria-label="Phone" type="tel" placeholder="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-8" />
        <Input aria-label="Value" type="number" min={0} placeholder="Value" value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-24" />
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
        <Button size="sm" disabled={pending || !name.trim()}>{pending && <Loader2 className="animate-spin" />} Add</Button>
      </div>
    </form>
  );
}
