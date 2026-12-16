import { csvFilename, csvRow, customCell, uniqueHeaders, type CsvValue } from "@/lib/csv";
import { addDaysIso, todayIn } from "@/lib/kpi";
import { can, ForbiddenError } from "@/lib/rbac";
import { isIsoDate, zonedToUtc } from "@/lib/time";
import { configRepository } from "@/server/repositories/config.repository";
import { withTransaction } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { BookingService } from "./booking.service";
import { DealService } from "./deal.service";
import { EntityService } from "./entity.service";
import { ValidationError } from "./errors";
import { InvoiceService } from "./invoice.service";
import { TaskService } from "./task.service";

export const EXPORT_RESOURCES = ["entities", "deals", "bookings", "tasks", "invoices", "quotes"] as const;
export type ExportResource = (typeof EXPORT_RESOURCES)[number];
export const isExportResource = (r: string): r is ExportResource => (EXPORT_RESOURCES as readonly string[]).includes(r);

/** Rows per export. Beyond this the file says so in its last line rather than silently stopping. */
export const EXPORT_MAX_ROWS = 50_000;
const PAGE = 500;
const BOOKING_MAX_DAYS = 366;

type Params = Record<string, string | string[] | undefined>;
type Ctx = ServiceContext & { timezone?: string };
const one = (p: Params, k: string) => (Array.isArray(p[k]) ? p[k]?.[0] : p[k]) as string | undefined;

async function customColumns(ctx: Ctx, target: "ENTITY" | "DEAL" | "BOOKING", taken: string[]) {
  const defs = (await configRepository.fieldDefinitions(ctx.tenantId)).filter((d) => d.target === target);
  const headers = uniqueHeaders(defs.map((d) => ({ label: d.label, key: d.key })), taken);
  return { headers, keys: defs.map((d) => d.key) };
}

/**
 * Builds CSV exports that follow the same filters and visibility as the screens (staff who only see
 * their own records only export those). Requires `records.export` (MANAGER+). Each export writes an
 * audit row with the filters and row count once the stream has finished.
 */
export const ExportService = {
  filename(ctx: Ctx, resource: ExportResource) {
    const t = ctx.terminology;
    const label = { entities: t.entity.plural, deals: t.deal.plural, bookings: t.booking.plural, tasks: t.task.plural, invoices: t.invoice.plural, quotes: t.quote.plural }[resource];
    return csvFilename([ctx.slug, label], todayIn(ctx.timezone ?? "UTC"));
  },

  /** Throws before any bytes are sent, so the route can answer 403/400 with a status code. */
  async prepare(ctx: Ctx, resource: ExportResource, params: Params) {
    if (!can(ctx.role, "records.export")) throw new ForbiddenError("Only managers and above can export.");
    const zone = ctx.timezone ?? "UTC";
    let from: string | undefined;
    let to: string | undefined;
    if (resource === "bookings") {
      const today = todayIn(zone);
      from = isIsoDate(one(params, "from")) ? one(params, "from") : addDaysIso(today, -90);
      to = isIsoDate(one(params, "to")) ? one(params, "to") : addDaysIso(today, 90);
      const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
      if (days < 0 || days > BOOKING_MAX_DAYS) throw new ValidationError(`Pick a date range of up to ${BOOKING_MAX_DAYS} days.`);
    }
    return { rows: this.rows(ctx, resource, params, { from, to }) };
  },

  async *rows(ctx: Ctx, resource: ExportResource, params: Params, range: { from?: string; to?: string }): AsyncGenerator<string> {
    const zone = ctx.timezone ?? "UTC";
    let count = 0;
    let truncated = false;
    const emit = (values: CsvValue[]) => {
      count++;
      return csvRow(values);
    };
    yield "﻿"; // BOM: Excel opens UTF-8 (names with accents, Urdu, Arabic) correctly.

    if (resource === "entities") {
      const base = ["ID", "Name", "Kind", "Email", "Phone", "Tags", "Owner", "Open " + ctx.terminology.deal.plural.toLowerCase(), "Created"];
      const custom = await customColumns(ctx, "ENTITY", base);
      yield csvRow([...base, ...custom.headers]);
      let cursor: string | undefined;
      do {
        const page = await EntityService.list(ctx, { ...params, cursor }, { limit: PAGE, withTotal: false });
        for (const e of page.items) {
          if (count >= EXPORT_MAX_ROWS) { truncated = true; break; }
          yield emit([e.id, e.name, e.kind, e.email, e.phone, e.tags.join("; "), e.owner, e.openDeals, e.createdAt.toISOString(), ...custom.keys.map((k) => customCell(e.customData[k]))]);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor && !truncated);
    }

    if (resource === "deals") {
      const t = ctx.terminology;
      const base = ["ID", "Title", t.pipeline.singular, "Stage", "Status", "Value", t.entity.singular, "Owner", "Expected close", "Closed", "Created"];
      const custom = await customColumns(ctx, "DEAL", base);
      yield csvRow([...base, ...custom.headers]);
      let cursor: string | undefined;
      do {
        const page = await DealService.page(ctx, params, { cursor, limit: PAGE });
        for (const d of page.items) {
          if (count >= EXPORT_MAX_ROWS) { truncated = true; break; }
          yield emit([d.id, d.title, d.pipeline.name, d.stage.name, d.status, d.value, d.entity.name, d.owner?.name, d.expectedCloseAt, d.closedAt, d.createdAt, ...custom.keys.map((k) => customCell(d.customData[k]))]);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor && !truncated);
    }

    if (resource === "bookings") {
      const t = ctx.terminology;
      const base = ["ID", "Title", "Date", "Start", "End", "Minutes", "Status", t.resource.singular, t.entity.singular, "Phone", t.deal.singular, "Assignee", "Notes"];
      const custom = await customColumns(ctx, "BOOKING", base);
      yield csvRow([...base, ...custom.headers]);
      const rows = await BookingService.range(
        ctx,
        { from: zonedToUtc(range.from as string, "00:00", zone), to: zonedToUtc(addDaysIso(range.to as string, 1), "00:00", zone), entityId: one(params, "entityId")?.slice(0, 40) },
        { maxDays: BOOKING_MAX_DAYS + 1, limit: EXPORT_MAX_ROWS + 1 },
      );
      for (const b of rows) {
        if (count >= EXPORT_MAX_ROWS) { truncated = true; break; }
        yield emit([b.id, b.title, b.date, b.startTime, b.endTime, b.durationMinutes, b.status, b.resource, b.entity.name, b.entity.phone, b.deal?.title, b.assignee?.name, b.notes, ...custom.keys.map((k) => customCell(b.customData[k]))]);
      }
    }

    if (resource === "tasks") {
      const t = ctx.terminology;
      const status = one(params, "view") === "done" ? "done" : "open";
      const assignee = one(params, "assignee");
      const assigneeId = assignee === "all" ? undefined : !assignee || assignee === "me" ? ctx.membershipId : assignee.slice(0, 40);
      yield csvRow(["ID", "Title", "Priority", "Due date", "Due time", "Completed", "Assignee", t.entity.singular, t.deal.singular, "Description"]);
      let cursor: string | undefined;
      do {
        const page = await TaskService.listFor(ctx, { status, assigneeId, cursor, limit: PAGE });
        for (const k of page.items) {
          if (count >= EXPORT_MAX_ROWS) { truncated = true; break; }
          yield emit([k.id, k.title, k.priority, k.dueDate, k.dueTime, k.completedAt, k.assignee?.name, k.entity?.name, k.deal?.title, k.description]);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor && !truncated);
    }

    if (resource === "invoices" || resource === "quotes") {
      const t = ctx.terminology;
      const kind = resource === "quotes" ? "QUOTE" : "INVOICE";
      const status = one(params, "status");
      const statuses = status && /^[A-Z]+$/.test(status) ? [status as never] : undefined;
      yield csvRow(["ID", "Number", "Status", "Currency", "Issued", "Due", "Subtotal", "Tax rate %", "Tax", "Total", "Sent", "Paid", t.entity.singular, "Email", t.deal.singular, "Line items"]);
      let cursor: string | undefined;
      do {
        const page = await InvoiceService.listFor(ctx, { kind, statuses, entityId: one(params, "entityId")?.slice(0, 40), cursor, limit: PAGE });
        for (const { invoice: i, entity, deal } of page.items) {
          if (count >= EXPORT_MAX_ROWS) { truncated = true; break; }
          const lines = i.lineItems.map((l) => `${l.quantity} × ${l.description} @ ${l.unitPrice}`).join(" | ");
          yield emit([i.id, i.number, i.status, i.currency, i.issuedAt, i.dueAt, i.subtotal, i.taxRate, i.tax, i.total, i.sentAt, i.paidAt, entity.name, entity.email, deal?.title, lines]);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor && !truncated);
    }

    if (truncated) yield csvRow([`Export stopped at ${EXPORT_MAX_ROWS} rows. Narrow the filters to export the rest.`]);

    const filters = Object.fromEntries(Object.entries(params).filter(([k, v]) => typeof v === "string" && k !== "cursor" && k !== "open"));
    await withTransaction((tx) =>
      AuditService.record(tx, ctx, { action: "export", resourceType: "Export", resourceId: resource, changes: { filters, ...range, rows: count, truncated } }),
    );
  },
};
