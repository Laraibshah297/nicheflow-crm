"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertCircle, CalendarClock, ListChecks } from "lucide-react";
import { useNiche } from "@/components/providers/niche-provider";
import { dueStatus, formatDate, formatFieldValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BoardCard } from "@/server/services/deal.service";

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";

/** Card body, shared by the sortable card and the drag overlay. */
export function DealCardBody({ card, overlay }: { card: BoardCard; overlay?: boolean }) {
  const { fieldsFor, workspace, formatMoney } = useNiche();
  const fields = fieldsFor("DEAL").filter((f) => f.showOnCard && card.customData[f.key] !== undefined);
  const fmt = { currency: workspace.currency, timezone: workspace.timezone };
  const due = card.expectedCloseAt && card.status === "OPEN" ? dueStatus(card.expectedCloseAt.slice(0, 10)) : null;

  return (
    <div
      className={cn(
        "grid gap-2 rounded-lg border bg-card p-3 text-left shadow-sm transition-colors",
        overlay ? "rotate-1 border-primary shadow-xl" : "hover:border-primary/60",
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{card.title}</p>
          {card.entity.name !== card.title && <p className="truncate text-xs text-muted-foreground">{card.entity.name}</p>}
        </div>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(card.value)}</span>
      </div>

      {fields.length > 0 && (
        <dl className="grid gap-0.5 text-xs">
          {fields.slice(0, 3).map((f) => (
            <div key={f.key} className="flex gap-1.5">
              <dt className="shrink-0 text-muted-foreground">{f.label}:</dt>
              <dd className="truncate">{formatFieldValue(f.type, card.customData[f.key], fmt)}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {card.expectedCloseAt && (
          <span className={cn("inline-flex items-center gap-1", due === "overdue" && "text-destructive", due === "soon" && "text-amber-500")}>
            <CalendarClock className="size-3.5" aria-hidden />
            {formatDate(card.expectedCloseAt, { timezone: "UTC" })}
          </span>
        )}
        {card.openTasks > 0 && (
          <span className="inline-flex items-center gap-1" title={`${card.openTasks} open`}>
            <ListChecks className="size-3.5" aria-hidden />
            {card.openTasks}
          </span>
        )}
        {card.incomplete && (
          <span className="inline-flex items-center gap-1 text-amber-500" title="Required fields are missing">
            <AlertCircle className="size-3.5" aria-hidden /> Needs details
          </span>
        )}
        {card.owner && (
          <span
            className="ml-auto grid size-6 place-items-center rounded-full bg-secondary text-[10px] font-semibold text-secondary-foreground"
            title={`Owner: ${card.owner.name}`}
          >
            {initials(card.owner.name)}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Sortable card. Pointer drag starts after 6 px (so a click opens the drawer); keyboard: Space
 * lifts, arrows move, Space drops, Escape cancels; Enter opens the drawer.
 */
export function SortableDealCard({ card, onOpen, disabled }: { card: BoardCard; onOpen: (id: string) => void; disabled?: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: "card", stageId: card.stageId },
    disabled,
  });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("list-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring", isDragging && "opacity-40")}
      data-card-id={card.id}
      {...attributes}
      {...listeners}
      aria-label={`${card.title}, ${card.entity.name}. Press Space to move, Enter to open.`}
      onClick={() => onOpen(card.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onOpen(card.id);
          return;
        }
        listeners?.onKeyDown?.(e);
      }}
    >
      <DealCardBody card={card} />
    </li>
  );
}
