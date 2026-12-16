import { INVOICE_STATUS_LABEL } from "@/lib/invoices";
import { localParts } from "@/lib/time";
import { searchRepository } from "@/server/repositories/search.repository";
import type { ServiceContext } from "@/types/context";
import { ownerScope } from "./visibility";

export type SearchHit = {
  type: "entity" | "deal" | "invoice" | "quote" | "booking" | "task";
  id: string;
  title: string;
  subtitle: string;
  /** Workspace-relative path that opens the record's drawer, e.g. `/entities?open=…`. */
  path: string;
};

export const SEARCH_MIN = 2;
const STATUS_WORD: Record<string, string> = { OPEN: "Open", WON: "Won", LOST: "Lost" };

/** ⌘K search across records the caller may see. Terms shorter than 2 characters return nothing. */
export const SearchService = {
  async search(ctx: ServiceContext & { timezone?: string }, raw: string): Promise<{ query: string; hits: SearchHit[] }> {
    const query = raw.trim().slice(0, 100);
    if (query.length < SEARCH_MIN) return { query, hits: [] };
    const zone = ctx.timezone ?? "UTC";
    const r = await searchRepository.global(ctx.tenantId, query, await ownerScope(ctx));
    const q = encodeURIComponent;
    const hits: SearchHit[] = [
      ...r.entities.map((e) => ({ type: "entity" as const, id: e.id, title: e.name, subtitle: [e.phone, e.email].filter(Boolean).join(" · "), path: `/entities?open=${q(e.id)}` })),
      ...r.deals.map((d) => ({
        type: "deal" as const, id: d.id, title: d.title,
        subtitle: `${d.entity.name} · ${d.stage.name}${d.status === "OPEN" ? "" : ` · ${STATUS_WORD[d.status]}`}`,
        path: `/pipeline?pipeline=${q(d.pipeline.key)}&open=${q(d.id)}`,
      })),
      ...r.invoices.map((i) => ({
        type: i.kind === "QUOTE" ? ("quote" as const) : ("invoice" as const), id: i.id, title: i.number,
        subtitle: `${i.entity.name} · ${INVOICE_STATUS_LABEL[i.status]} · ${i.currency} ${i.total.toFixed(2)}`,
        path: `/invoices?${i.kind === "QUOTE" ? "tab=quotes&" : ""}open=${q(i.id)}`,
      })),
      ...r.bookings.map((b) => {
        const at = localParts(b.startsAt, zone);
        return { type: "booking" as const, id: b.id, title: b.title, subtitle: `${b.entity.name} · ${at.date} ${at.time}${b.status === "CANCELLED" ? " · Cancelled" : ""}`, path: `/bookings?week=${at.date}&open=${q(b.id)}` };
      }),
      ...r.tasks.map((t) => ({
        type: "task" as const, id: t.id, title: t.title,
        subtitle: [t.completedAt ? "Completed" : t.dueAt ? `Due ${localParts(t.dueAt, zone).date}` : "No due date", t.assignee ? (t.assignee.user.name ?? t.assignee.user.email) : null].filter(Boolean).join(" · "),
        path: `/tasks?${t.completedAt ? "view=done&" : ""}assignee=all&open=${q(t.id)}`,
      })),
    ];
    return { query, hits };
  },
};
