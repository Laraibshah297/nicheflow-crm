import type { Prisma } from "@prisma/client";
import { buildCustomDataSchema } from "@/lib/custom-fields";
import {
  CORE_TARGETS,
  importChunkSchema,
  mapRow,
  mappingProblems,
  normalizePhone,
  type ImportChunkInput,
  type ImportField,
  type ImportRowResult,
  type ImportTarget,
} from "@/lib/import";
import { can, ForbiddenError } from "@/lib/rbac";
import { entityCoreSchema } from "@/lib/validation/records";
import { configRepository } from "@/server/repositories/config.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { memberRepository } from "@/server/repositories/member.repository";
import { withTransaction } from "@/server/repositories/transaction";
import { PlanService } from "./plan.service";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { ValidationError } from "./errors";

const asOptions = (raw: unknown) => (Array.isArray(raw) ? raw.filter((o): o is string => typeof o === "string") : []);

async function entityDefs(tenantId: string) {
  return (await configRepository.fieldDefinitions(tenantId)).filter((d) => d.target === "ENTITY");
}

const toImportFields = (defs: Awaited<ReturnType<typeof entityDefs>>): ImportField[] =>
  defs.map((d) => ({ key: d.key, label: d.label, type: d.type, options: asOptions(d.options), required: d.required }));

const issueText = (e: { issues: Array<{ message: string }> }) => e.issues.map((i) => i.message);

/**
 * CSV import of records (docs/02 §6d), MANAGER+. The browser parses the file and sends it in chunks
 * of ≤250 rows: first as a dry run (validation + duplicate check, nothing written), then for real.
 * Each real chunk is one transaction. Imports do not fire webhooks, automations or assignment
 * notifications (a 10k-row import would flood them); one audit row is written per chunk.
 */
export const ImportService = {
  async fields(ctx: ServiceContext) {
    if (!can(ctx.role, "records.import")) throw new ForbiddenError("Only managers and above can import.");
    return toImportFields(await entityDefs(ctx.tenantId));
  },

  async run(ctx: ServiceContext, raw: ImportChunkInput) {
    if (!can(ctx.role, "records.import")) throw new ForbiddenError("Only managers and above can import.");
    const input = importChunkSchema.parse(raw);
    const defs = await entityDefs(ctx.tenantId);
    const fields = toImportFields(defs);
    const valid = new Set<string>([...CORE_TARGETS, ...fields.map((f) => `custom.${f.key}`)]);
    const mapping = input.mapping.map((m) => (valid.has(m) ? m : "")) as ImportTarget[];
    const problems = mappingProblems(mapping, fields);
    if (problems.length) throw new ValidationError(problems[0] ?? "Check the column mapping.");

    const members = await memberRepository.list(ctx.tenantId);
    const memberByEmail = new Map(members.map((m) => [m.user.email.toLowerCase(), m.id]));
    const customSchema = buildCustomDataSchema(defs);
    const extraTag = input.tag?.trim() || null;
    const mappedCustom = new Set(mapping.filter((m) => m.startsWith("custom.")).map((m) => m.slice(7)));
    const ownerMapped = mapping.includes("owner");
    const kindMapped = mapping.includes("kind");

    const prepared = input.rows.map((row, i) => {
      const m = mapRow(row, mapping, fields, input.dateFormat);
      const errors = [...m.errors];
      const core = entityCoreSchema.safeParse({ kind: m.kind, name: m.name, email: m.email, phone: m.phone, tags: extraTag ? [...new Set([...m.tags, extraTag])].slice(0, 20) : m.tags });
      if (!core.success) for (const msg of issueText(core.error)) if (!(msg === "Name is required" && errors.includes("Name is missing"))) errors.push(msg);
      let ownerId: string | null = null;
      if (m.owner) {
        ownerId = memberByEmail.get(m.owner) ?? null;
        if (!ownerId) errors.push(`No workspace member with the email ${m.owner}`);
      }
      const custom = customSchema.safeParse(m.customData);
      if (!custom.success) for (const msg of issueText(custom.error)) if (!errors.includes(msg)) errors.push(msg);
      const customData = custom.success ? Object.fromEntries(Object.entries(custom.data).filter(([k, v]) => mappedCustom.has(k) && v !== null && v !== undefined)) : {};
      return { row: input.firstRow + i, errors, core: core.success ? core.data : null, ownerId, customData };
    });

    const emails = [...new Set(prepared.flatMap((p) => (p.core?.email ? [p.core.email] : [])))];
    const phones = [...new Set(prepared.flatMap((p) => (p.core?.phone ? [normalizePhone(p.core.phone)] : [])))];

    return withTransaction(
      async (tx) => {
        const matches = input.mode === "create" ? [] : await entityRepository.findMatches(tx, ctx.tenantId, emails, phones);
        const byEmail = new Map<string, string>();
        const byPhone = new Map<string, string>();
        for (const m of matches) {
          if (m.email && !byEmail.has(m.email.toLowerCase())) byEmail.set(m.email.toLowerCase(), m.id);
          if (m.phone && !byPhone.has(normalizePhone(m.phone))) byPhone.set(normalizePhone(m.phone), m.id);
        }
        const seen = new Set<string>();
        const results: ImportRowResult[] = [];
        const plan = await PlanService.room(tx, ctx.tenantId, "records");
        let recordRoom = plan.room;

        for (const p of prepared) {
          if (p.errors.length || !p.core) {
            results.push({ row: p.row, status: "error", message: p.errors.join("; ") || "Invalid row" });
            continue;
          }
          const c = p.core;
          const keys = [c.email ? `e:${c.email}` : null, c.phone ? `p:${normalizePhone(c.phone)}` : null].filter((k): k is string => k !== null);
          const repeat = input.mode !== "create" && keys.some((k) => seen.has(k));
          keys.forEach((k) => seen.add(k));
          if (repeat) {
            results.push({ row: p.row, status: "duplicate", message: "Same email or phone as an earlier row in this file" });
            continue;
          }
          const matchId = (c.email && byEmail.get(c.email)) || (c.phone && byPhone.get(normalizePhone(c.phone))) || null;

          if (matchId && input.mode === "skip") {
            results.push({ row: p.row, status: "duplicate", message: "Matches an existing record (email or phone)", id: matchId });
            continue;
          }
          if (matchId && input.mode === "update") {
            if (input.dryRun) {
              results.push({ row: p.row, status: "update", id: matchId });
              continue;
            }
            const before = await entityRepository.findById(ctx.tenantId, matchId, tx);
            if (!before) {
              results.push({ row: p.row, status: "error", message: "The matching record was deleted meanwhile" });
              continue;
            }
            await entityRepository.update(tx, ctx.tenantId, matchId, {
              name: c.name,
              ...(c.email ? { email: c.email } : {}),
              ...(c.phone ? { phone: c.phone } : {}),
              ...(kindMapped ? { kind: c.kind } : {}),
              ...(ownerMapped && p.ownerId ? { ownerId: p.ownerId } : {}),
              tags: [...new Set([...before.tags, ...c.tags])].slice(0, 20),
              customData: { ...((before.customData ?? {}) as Record<string, unknown>), ...p.customData } as Prisma.InputJsonValue,
            });
            results.push({ row: p.row, status: "updated", id: matchId });
            continue;
          }
          if (recordRoom < 1) {
            results.push({ row: p.row, status: "error", message: `Plan limit: ${plan.message}` });
            continue;
          }
          recordRoom--;
          if (input.dryRun) {
            results.push({ row: p.row, status: "ready" });
            continue;
          }
          const e = await entityRepository.create(tx, ctx.tenantId, {
            kind: c.kind,
            name: c.name,
            email: c.email || null,
            phone: c.phone || null,
            tags: c.tags,
            ownerId: p.ownerId ?? ctx.membershipId,
            source: "import",
            customData: p.customData as Prisma.InputJsonValue,
          });
          results.push({ row: p.row, status: "created", id: e.id });
        }

        const counts = {
          created: results.filter((r) => r.status === "created").length,
          updated: results.filter((r) => r.status === "updated").length,
          ready: results.filter((r) => r.status === "ready").length,
          update: results.filter((r) => r.status === "update").length,
          duplicate: results.filter((r) => r.status === "duplicate").length,
          error: results.filter((r) => r.status === "error").length,
        };
        if (!input.dryRun && (counts.created || counts.updated)) {
          await AuditService.record(tx, ctx, {
            action: "import",
            resourceType: "Entity",
            resourceId: "csv-import",
            changes: { rows: `${input.firstRow}-${input.firstRow + input.rows.length - 1}`, mode: input.mode, tag: extraTag, ...counts },
          });
        }
        return { results, counts };
      },
      { timeoutMs: 60_000 },
    );
  },
};
