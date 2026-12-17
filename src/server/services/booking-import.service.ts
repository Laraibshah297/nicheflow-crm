import type { Prisma } from "@prisma/client";
import {
  BOOKING_TARGETS,
  bookingImportChunkSchema,
  bookingMappingProblems,
  mapBookingRow,
  type BookingImportChunkInput,
  type BookingImportTarget,
} from "@/lib/booking-import";
import { buildCustomDataSchema } from "@/lib/custom-fields";
import { normalizePhone, type ImportField, type ImportRowResult } from "@/lib/import";
import { can, ForbiddenError } from "@/lib/rbac";
import { localParts, zonedToUtc } from "@/lib/time";
import { ACTIVE_BOOKING_STATUSES } from "@/lib/validation/bookings";
import { entityCoreSchema } from "@/lib/validation/records";
import { bookingRepository } from "@/server/repositories/booking.repository";
import { configRepository } from "@/server/repositories/config.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { memberRepository } from "@/server/repositories/member.repository";
import { withTransaction } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { ValidationError } from "./errors";
import { PlanService } from "./plan.service";

const asOptions = (raw: unknown) => (Array.isArray(raw) ? raw.filter((o): o is string => typeof o === "string") : []);
const memberName = (m: { user: { name: string | null; email: string } } | null | undefined) => (m ? (m.user.name ?? m.user.email) : null);
const issueText = (e: { issues: Array<{ message: string }> }) => e.issues.map((i) => i.message);

async function bookingFields(tenantId: string) {
  const defs = (await configRepository.fieldDefinitions(tenantId)).filter((d) => d.target === "BOOKING");
  const fields: ImportField[] = defs.map((d) => ({ key: d.key, label: d.label, type: d.type, options: asOptions(d.options), required: d.required }));
  return { defs, fields };
}

export type BookingImportCounts = { created: number; updated: number; ready: number; update: number; duplicate: number; error: number; newRecords: number };

/**
 * CSV import of bookings (docs/02 §6l), MANAGER+. Same contract as the record and deal imports:
 * ≤250-row chunks, a dry run first, each real chunk one transaction with one `import` audit row
 * and no webhooks, automations, notifications or client emails. `source = "import"`.
 *
 * Rows find their record like the deal import (email → phone → unique name; optionally created
 * and tagged). A row duplicates an existing booking when the same record already has one starting
 * at the same moment. Future, active bookings are checked for double bookings (same member or
 * resource) and count towards the plan's monthly allowance; history (start in the past) does not.
 */
export const BookingImportService = {
  async options(ctx: ServiceContext) {
    if (!can(ctx.role, "records.import")) throw new ForbiddenError("Only managers and above can import.");
    const [{ fields }, resources] = await Promise.all([bookingFields(ctx.tenantId), configRepository.bookingResources(ctx.tenantId)]);
    return { fields, resources };
  },

  async run(ctx: ServiceContext, raw: BookingImportChunkInput, now = new Date()) {
    if (!can(ctx.role, "records.import")) throw new ForbiddenError("Only managers and above can import.");
    const input = bookingImportChunkSchema.parse(raw);
    const words = { booking: ctx.terminology.booking.singular, entity: ctx.terminology.entity.singular };
    const zone = ctx.timezone ?? "UTC";

    const { defs, fields } = await bookingFields(ctx.tenantId);
    const valid = new Set<string>([...BOOKING_TARGETS, ...fields.map((f) => `custom.${f.key}`)]);
    const mapping = input.mapping.map((m) => (valid.has(m) ? m : "")) as BookingImportTarget[];
    const problems = bookingMappingProblems(mapping, fields, words);
    if (problems.length) throw new ValidationError(problems[0] ?? "Check the column mapping.");

    const [members, resources] = await Promise.all([memberRepository.list(ctx.tenantId), configRepository.bookingResources(ctx.tenantId)]);
    const memberByEmail = new Map(members.map((m) => [m.user.email.toLowerCase(), m.id]));
    const resourceByName = new Map(resources.map((r) => [r.toLowerCase(), r]));
    const customSchema = buildCustomDataSchema(defs);
    const mappedCustom = new Set(mapping.filter((m) => m.startsWith("custom.")).map((m) => m.slice(7)));
    const tag = input.tag?.trim() || null;

    const prepared = input.rows.map((row, i) => {
      const m = mapBookingRow(row, mapping, fields, input.dateFormat, words.booking);
      const errors = [...m.errors];
      let assigneeId: string | null = null;
      if (m.assignee) {
        assigneeId = memberByEmail.get(m.assignee) ?? null;
        if (!assigneeId) errors.push(`No workspace member with the email ${m.assignee}`);
      }
      let resource: string | null = null;
      if (m.resource) {
        resource = resources.length ? (resourceByName.get(m.resource.toLowerCase()) ?? null) : m.resource.slice(0, 60);
        if (!resource) errors.push(`Unknown resource "${m.resource}" (yours: ${resources.join(", ")}). Add it in Settings → General first.`);
      }
      const custom = customSchema.safeParse(m.customData);
      if (!custom.success) for (const msg of issueText(custom.error)) if (!errors.includes(msg)) errors.push(msg);
      const customData = custom.success ? Object.fromEntries(Object.entries(custom.data).filter(([k, v]) => mappedCustom.has(k) && v !== null && v !== undefined)) : {};
      const startsAt = m.date && m.time ? zonedToUtc(m.date, m.time, zone) : null;
      const endsAt = startsAt ? new Date(startsAt.getTime() + m.durationMinutes * 60_000) : null;
      const email = m.record.email;
      const phone = m.record.phone ? normalizePhone(m.record.phone) : "";
      return { row: input.firstRow + i, m, errors, assigneeId, resource, customData, startsAt, endsAt, email, phone, name: m.record.name };
    });

    const emails = [...new Set(prepared.flatMap((p) => (p.email ? [p.email] : [])))];
    const phones = [...new Set(prepared.flatMap((p) => (p.phone ? [p.phone] : [])))];
    // Rows with neither email nor phone are matched by name (even when other rows have them).
    const names = [...new Set(prepared.flatMap((p) => (p.name && !p.email && !p.phone ? [p.name.toLowerCase()] : [])))];
    const starts = [...new Set(prepared.flatMap((p) => (p.startsAt ? [p.startsAt.getTime()] : [])))].map((t) => new Date(t));

    return withTransaction(
      async (tx) => {
        // Locks: the tenant row (plan room) first, then the booking lock, like BookingService.create.
        const recordPlan = await PlanService.room(tx, ctx.tenantId, "records", now);
        const bookingPlan = await PlanService.room(tx, ctx.tenantId, "bookingsPerMonth", now);
        let recordRoom = recordPlan.room;
        let bookingRoom = bookingPlan.room;
        await bookingRepository.lock(tx, ctx.tenantId);

        const [matches, named] = await Promise.all([
          entityRepository.findMatches(tx, ctx.tenantId, emails, phones),
          entityRepository.findByNames(tx, ctx.tenantId, names),
        ]);
        const byEmail = new Map<string, string>();
        const byPhone = new Map<string, string>();
        for (const e of matches) {
          if (e.email && !byEmail.has(e.email.toLowerCase())) byEmail.set(e.email.toLowerCase(), e.id);
          if (e.phone && !byPhone.has(normalizePhone(e.phone))) byPhone.set(normalizePhone(e.phone), e.id);
        }
        const byName = new Map<string, string[]>();
        for (const e of named) byName.set(e.name.toLowerCase(), [...(byName.get(e.name.toLowerCase()) ?? []), e.id]);

        const existingIds = [...new Set([...byEmail.values(), ...byPhone.values(), ...[...byName.values()].filter((v) => v.length === 1).flat()])];
        const existing = input.mode === "create" ? [] : await bookingRepository.forEntitiesAt(tx, ctx.tenantId, existingIds, starts);
        const bookingByKey = new Map<string, (typeof existing)[number]>();
        for (const b of existing) {
          const k = `${b.entityId}|${b.startsAt.getTime()}`;
          if (!bookingByKey.has(k)) bookingByKey.set(k, b);
        }

        const newRecords = new Map<string, string>();
        const createdIds = new Map<string, string>();
        const seen = new Set<string>();
        const results: ImportRowResult[] = [];
        let newRecordCount = 0;

        for (const p of prepared) {
          if (p.errors.length || !p.startsAt || !p.endsAt) {
            results.push({ row: p.row, status: "error", message: p.errors.join("; ") || "Invalid row" });
            continue;
          }

          // 1. Whose booking?
          let entityId: string | null = null;
          let newKey: string | null = null;
          if (p.email || p.phone) {
            entityId = (p.email && byEmail.get(p.email)) || (p.phone && byPhone.get(p.phone)) || null;
          } else if (p.name) {
            const hits = byName.get(p.name.toLowerCase()) ?? [];
            if (hits.length > 1) {
              results.push({ row: p.row, status: "error", message: `${hits.length} ${ctx.terminology.entity.plural.toLowerCase()} are called "${p.name}". Add an email or phone column to pick one.` });
              continue;
            }
            entityId = hits[0] ?? null;
          }
          let newRecord: { name: string; email: string; phone: string } | null = null;
          if (!entityId) {
            const keys = [p.email && `e:${p.email}`, p.phone && `p:${p.phone}`, !p.email && !p.phone && p.name && `n:${p.name.toLowerCase()}`].filter((k): k is string => Boolean(k));
            const already = keys.map((k) => newRecords.get(k)).find(Boolean);
            if (already) {
              newKey = already;
              entityId = createdIds.get(already) ?? null;
            } else {
              if (!input.createRecords) {
                results.push({ row: p.row, status: "error", message: `No matching ${words.entity.toLowerCase()} (by ${p.email ? "email" : p.phone ? "phone" : "name"})` });
                continue;
              }
              const core = entityCoreSchema.safeParse({ kind: "PERSON", name: p.name || p.m.record.email || p.m.record.phone, email: p.m.record.email, phone: p.m.record.phone, tags: tag ? [tag] : [] });
              if (!core.success) {
                results.push({ row: p.row, status: "error", message: `${words.entity}: ${issueText(core.error).join("; ")}` });
                continue;
              }
              newRecord = { name: core.data.name, email: core.data.email ?? "", phone: core.data.phone ?? "" };
              newKey = `new:${keys[0] ?? p.row}`;
            }
          }

          // 2. Duplicate? Same record, same start.
          const fileKey = `${newKey ?? entityId}|${p.startsAt.getTime()}`;
          if (input.mode !== "create" && seen.has(fileKey)) {
            results.push({ row: p.row, status: "duplicate", message: `Same ${words.entity.toLowerCase()} and start time as an earlier row in this file` });
            continue;
          }
          const match = entityId && !newKey && input.mode !== "create" ? bookingByKey.get(`${entityId}|${p.startsAt.getTime()}`) : undefined;
          if (match && input.mode === "skip") {
            seen.add(fileKey);
            results.push({ row: p.row, status: "duplicate", message: `This ${words.entity.toLowerCase()} already has a ${words.booking.toLowerCase()} at that time`, id: match.id });
            continue;
          }

          // 3. Double booking? Only for future, active bookings: history is imported as it was.
          const active = ACTIVE_BOOKING_STATUSES.includes(p.m.status);
          const future = p.startsAt.getTime() >= now.getTime();
          if (active && future && (p.assigneeId || p.resource)) {
            const clashes = await bookingRepository.conflicts(tx, ctx.tenantId, { from: p.startsAt, to: p.endsAt, resource: p.resource, assigneeId: p.assigneeId, excludeId: match?.id, statuses: ACTIVE_BOOKING_STATUSES });
            if (clashes[0]) {
              const c = clashes[0];
              const who = c.resource && c.resource === p.resource ? c.resource : (memberName(c.assignee) ?? "That person");
              results.push({ row: p.row, status: "error", message: `${who} is already booked ${localParts(c.startsAt, zone).time}–${localParts(c.endsAt, zone).time} (${c.title} · ${c.entity.name})` });
              continue;
            }
          }
          seen.add(fileKey);

          if (match && input.mode === "update") {
            if (input.dryRun) {
              results.push({ row: p.row, status: "update", id: match.id });
              continue;
            }
            const data: Prisma.BookingUncheckedUpdateManyInput = {
              title: p.m.title,
              endsAt: p.endsAt,
              status: p.m.status,
              ...(mapping.includes("assignee") && p.assigneeId ? { assigneeId: p.assigneeId } : {}),
              ...(mapping.includes("resource") && p.resource ? { resource: p.resource } : {}),
              ...(p.m.notes ? { notes: p.m.notes } : {}),
              customData: { ...((match.customData ?? {}) as Record<string, unknown>), ...p.customData } as Prisma.InputJsonValue,
            };
            const after = await bookingRepository.update(tx, ctx.tenantId, match.id, data);
            results.push(after ? { row: p.row, status: "updated", id: match.id } : { row: p.row, status: "error", message: `The ${words.booking.toLowerCase()} was deleted meanwhile` });
            continue;
          }

          // 4. Plan allowances: new records, and future bookings this month.
          if (newRecord && recordRoom < 1) {
            results.push({ row: p.row, status: "error", message: `Plan limit: ${recordPlan.message}` });
            continue;
          }
          if (future && bookingRoom < 1) {
            results.push({ row: p.row, status: "error", message: `Plan limit: ${bookingPlan.message}` });
            continue;
          }
          if (newRecord) {
            recordRoom--;
            newRecordCount++;
            const keys = [p.email && `e:${p.email}`, p.phone && `p:${p.phone}`, !p.email && !p.phone && p.name && `n:${p.name.toLowerCase()}`].filter((k): k is string => Boolean(k));
            keys.forEach((k) => newRecords.set(k, newKey as string));
          }
          if (future) bookingRoom--;
          if (input.dryRun) {
            results.push({ row: p.row, status: "ready" });
            continue;
          }

          // 5. Write.
          if (newRecord) {
            const e = await entityRepository.create(tx, ctx.tenantId, {
              kind: "PERSON",
              name: newRecord.name,
              email: newRecord.email || null,
              phone: newRecord.phone || null,
              tags: tag ? [tag] : [],
              ownerId: p.assigneeId ?? ctx.membershipId,
              source: "import",
              customData: {},
            });
            entityId = e.id;
            if (newKey) createdIds.set(newKey, e.id);
          }
          if (!entityId) {
            results.push({ row: p.row, status: "error", message: "Invalid row" });
            continue;
          }
          const b = await bookingRepository.createPlain(tx, ctx.tenantId, {
            entityId,
            title: p.m.title,
            startsAt: p.startsAt,
            endsAt: p.endsAt,
            status: p.m.status,
            resource: p.resource,
            assigneeId: p.assigneeId,
            notes: p.m.notes || null,
            source: "import",
            customData: p.customData as Prisma.InputJsonValue,
          });
          results.push({ row: p.row, status: "created", id: b.id });
        }

        const counts: BookingImportCounts = {
          created: results.filter((r) => r.status === "created").length,
          updated: results.filter((r) => r.status === "updated").length,
          ready: results.filter((r) => r.status === "ready").length,
          update: results.filter((r) => r.status === "update").length,
          duplicate: results.filter((r) => r.status === "duplicate").length,
          error: results.filter((r) => r.status === "error").length,
          newRecords: newRecordCount,
        };
        if (!input.dryRun && (counts.created || counts.updated)) {
          await AuditService.record(tx, ctx, {
            action: "import",
            resourceType: "Booking",
            resourceId: "csv-import",
            changes: { rows: `${input.firstRow}-${input.firstRow + input.rows.length - 1}`, mode: input.mode, tag, ...counts },
          });
        }
        return { results, counts };
      },
      { timeoutMs: 60_000 },
    );
  },
};
