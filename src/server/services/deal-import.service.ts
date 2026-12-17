import type { Prisma } from "@prisma/client";
import { buildCustomDataSchema } from "@/lib/custom-fields";
import {
  DEAL_TARGETS,
  dealImportChunkSchema,
  dealMappingProblems,
  mapDealRow,
  matchStage,
  type DealImportChunkInput,
  type DealImportTarget,
} from "@/lib/deal-import";
import { POSITION_STEP } from "@/lib/fractional";
import { normalizePhone, type ImportField, type ImportRowResult } from "@/lib/import";
import { can, ForbiddenError } from "@/lib/rbac";
import { entityCoreSchema } from "@/lib/validation/records";
import { configRepository } from "@/server/repositories/config.repository";
import { dealRepository } from "@/server/repositories/deal.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { memberRepository } from "@/server/repositories/member.repository";
import { pipelineRepository } from "@/server/repositories/pipeline.repository";
import { withTransaction } from "@/server/repositories/transaction";
import { PlanService } from "./plan.service";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";

const asOptions = (raw: unknown) => (Array.isArray(raw) ? raw.filter((o): o is string => typeof o === "string") : []);

async function dealFields(tenantId: string) {
  const defs = (await configRepository.fieldDefinitions(tenantId)).filter((d) => d.target === "DEAL");
  const fields: ImportField[] = defs.map((d) => ({ key: d.key, label: d.label, type: d.type, options: asOptions(d.options), required: d.required }));
  return { defs, fields };
}

const issueText = (e: { issues: Array<{ message: string }> }) => e.issues.map((i) => i.message);
const statusFor = (s: { isWon: boolean; isLost: boolean }) => (s.isWon ? "WON" : s.isLost ? "LOST" : "OPEN") as "WON" | "LOST" | "OPEN";
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

export type DealImportCounts = { created: number; updated: number; ready: number; update: number; duplicate: number; error: number; newRecords: number };

/**
 * CSV import of deals into one pipeline (docs/02 §6d), MANAGER+. Same contract as the record
 * import: the browser sends ≤250-row chunks, first as a dry run, then for real; each real chunk is
 * one transaction with one `import` audit row and no webhooks, automations or notifications.
 *
 * Each row is linked to a record: by email, else phone, else (only when neither is in the file)
 * by an exact, unambiguous name. With `createRecords` a missing record is created (tagged with the
 * batch tag). A row duplicates an existing deal when the same record already has a live deal with
 * the same title in this pipeline.
 */
export const DealImportService = {
  async options(ctx: ServiceContext) {
    if (!can(ctx.role, "records.import")) throw new ForbiddenError("Only managers and above can import.");
    const [{ fields }, pipelines] = await Promise.all([dealFields(ctx.tenantId), pipelineRepository.withStages(ctx.tenantId)]);
    return {
      fields,
      pipelines: pipelines.map((p) => ({ key: p.key, name: p.name, isDefault: p.isDefault, stages: p.stages.map((s) => ({ key: s.key, name: s.name, isWon: s.isWon, isLost: s.isLost })) })),
    };
  },

  async run(ctx: ServiceContext, raw: DealImportChunkInput) {
    if (!can(ctx.role, "records.import")) throw new ForbiddenError("Only managers and above can import.");
    const input = dealImportChunkSchema.parse(raw);
    const words = { deal: ctx.terminology.deal.singular, entity: ctx.terminology.entity.singular };
    const pipeline = (await pipelineRepository.withStages(ctx.tenantId)).find((p) => p.key === input.pipelineKey);
    if (!pipeline) throw new NotFoundError("Pipeline");
    if (!pipeline.stages.length) throw new ValidationError("That pipeline has no stages.");

    const { defs, fields } = await dealFields(ctx.tenantId);
    const valid = new Set<string>([...DEAL_TARGETS, ...fields.map((f) => `custom.${f.key}`)]);
    const mapping = input.mapping.map((m) => (valid.has(m) ? m : "")) as DealImportTarget[];
    const problems = dealMappingProblems(mapping, fields, words);
    if (problems.length) throw new ValidationError(problems[0] ?? "Check the column mapping.");

    const members = await memberRepository.list(ctx.tenantId);
    const memberByEmail = new Map(members.map((m) => [m.user.email.toLowerCase(), m.id]));
    const customSchema = buildCustomDataSchema(defs);
    const mappedCustom = new Set(mapping.filter((m) => m.startsWith("custom.")).map((m) => m.slice(7)));
    const stageMapped = mapping.includes("stage");
    const byRecordKey = mapping.some((m) => m === "record_email" || m === "record_phone");
    const tag = input.tag?.trim() || null;
    const stageNames = pipeline.stages.map((s) => s.name).join(", ");

    const prepared = input.rows.map((row, i) => {
      const m = mapDealRow(row, mapping, fields, input.dateFormat);
      const errors = [...m.errors];
      const stage = matchStage(pipeline.stages, m.stage);
      if (!stage) errors.push(`No stage called "${m.stage}" in ${pipeline.name} (stages: ${stageNames})`);
      let ownerId: string | null = null;
      if (m.owner) {
        ownerId = memberByEmail.get(m.owner) ?? null;
        if (!ownerId) errors.push(`No workspace member with the email ${m.owner}`);
      }
      const custom = customSchema.safeParse(m.customData);
      if (!custom.success) for (const msg of issueText(custom.error)) if (!errors.includes(msg)) errors.push(msg);
      const customData = custom.success ? Object.fromEntries(Object.entries(custom.data).filter(([k, v]) => mappedCustom.has(k) && v !== null && v !== undefined)) : {};
      const email = m.record.email;
      const phone = m.record.phone ? normalizePhone(m.record.phone) : "";
      return { row: input.firstRow + i, m, errors, stage, ownerId, customData, email, phone, name: m.record.name };
    });

    const emails = [...new Set(prepared.flatMap((p) => (p.email ? [p.email] : [])))];
    const phones = [...new Set(prepared.flatMap((p) => (p.phone ? [p.phone] : [])))];
    const names = byRecordKey ? [] : [...new Set(prepared.flatMap((p) => (p.name ? [p.name.toLowerCase()] : [])))];

    return withTransaction(
      async (tx) => {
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
        const existingDeals = input.mode === "create" ? [] : await dealRepository.forEntities(tx, ctx.tenantId, pipeline.id, existingIds);
        const dealByKey = new Map<string, (typeof existingDeals)[number]>();
        for (const d of existingDeals) {
          const k = `${d.entityId}|${d.title.trim().toLowerCase()}`;
          if (!dealByKey.has(k)) dealByKey.set(k, d);
        }

        // Records this chunk creates (or would create, in a dry run): lookup key (email / phone /
        // name) → a stable `new:` key, and that key → the real id once written.
        const newRecords = new Map<string, string>();
        const createdIds = new Map<string, string>();
        const seen = new Set<string>();
        const lastPos = new Map<string, number>();
        if (!input.dryRun) {
          // Stage rows locked in board order, so concurrent moves/imports can't deadlock.
          for (const s of pipeline.stages) await dealRepository.lockStage(tx, ctx.tenantId, s.id);
        }
        const nextPosition = async (stageId: string) => {
          const cur = lastPos.get(stageId) ?? (await dealRepository.edgePosition(tx, ctx.tenantId, stageId, "last")) ?? 0;
          const pos = cur + POSITION_STEP;
          lastPos.set(stageId, pos);
          return pos;
        };

        const results: ImportRowResult[] = [];
        let newRecordCount = 0;
        const plan = await PlanService.room(tx, ctx.tenantId, "records");
        let recordRoom = plan.room;

        for (const p of prepared) {
          if (p.errors.length || !p.stage) {
            results.push({ row: p.row, status: "error", message: p.errors.join("; ") || "Invalid row" });
            continue;
          }
          const stage = p.stage;

          // 1. Which record?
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
              keys.forEach((k) => newRecords.set(k, newKey as string));
            }
          }

          // 2. Duplicate deal?
          const titleKey = p.m.title.trim().toLowerCase();
          const fileKey = `${newKey ?? entityId}|${titleKey}`;
          if (input.mode !== "create" && seen.has(fileKey)) {
            results.push({ row: p.row, status: "duplicate", message: `Same ${words.entity.toLowerCase()} and title as an earlier row in this file` });
            continue;
          }
          seen.add(fileKey);
          const existing = entityId && !newKey && input.mode !== "create" ? dealByKey.get(`${entityId}|${titleKey}`) : undefined;
          if (existing && input.mode === "skip") {
            results.push({ row: p.row, status: "duplicate", message: `This ${words.entity.toLowerCase()} already has a ${words.deal.toLowerCase()} with this title in ${pipeline.name}`, id: existing.id });
            continue;
          }

          if (existing && input.mode === "update") {
            if (input.dryRun) {
              results.push({ row: p.row, status: "update", id: existing.id });
              continue;
            }
            const data: Prisma.DealUncheckedUpdateInput = {
              ...(p.m.value !== null ? { value: p.m.value } : {}),
              ...(p.m.expectedClose ? { expectedCloseAt: day(p.m.expectedClose) } : {}),
              ...(p.ownerId ? { ownerId: p.ownerId } : {}),
              customData: { ...((existing.customData ?? {}) as Record<string, unknown>), ...p.customData } as Prisma.InputJsonValue,
            };
            if (stageMapped && p.m.stage && stage.id !== existing.stageId) {
              const status = statusFor(stage);
              Object.assign(data, { stageId: stage.id, status, position: await nextPosition(stage.id), closedAt: status === "OPEN" ? null : existing.status === status && existing.closedAt ? existing.closedAt : new Date() });
            }
            const after = await dealRepository.update(tx, ctx.tenantId, existing.id, data);
            results.push(after ? { row: p.row, status: "updated", id: existing.id } : { row: p.row, status: "error", message: `The ${words.deal.toLowerCase()} was deleted meanwhile` });
            continue;
          }

          if (newRecord) {
            if (recordRoom < 1) {
              results.push({ row: p.row, status: "error", message: `Plan limit: ${plan.message}` });
              continue;
            }
            recordRoom--;
            newRecordCount++;
          }
          if (input.dryRun) {
            results.push({ row: p.row, status: "ready" });
            continue;
          }

          // 3. Write.
          if (newRecord) {
            const e = await entityRepository.create(tx, ctx.tenantId, {
              kind: "PERSON",
              name: newRecord.name,
              email: newRecord.email || null,
              phone: newRecord.phone || null,
              tags: tag ? [tag] : [],
              ownerId: p.ownerId ?? ctx.membershipId,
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
          const status = statusFor(stage);
          const d = await dealRepository.create(tx, ctx.tenantId, {
            pipelineId: pipeline.id,
            stageId: stage.id,
            entityId,
            title: p.m.title,
            value: p.m.value ?? 0,
            status,
            closedAt: status === "OPEN" ? null : new Date(),
            expectedCloseAt: p.m.expectedClose ? day(p.m.expectedClose) : null,
            position: await nextPosition(stage.id),
            ownerId: p.ownerId ?? ctx.membershipId,
            customData: p.customData as Prisma.InputJsonValue,
          });
          results.push({ row: p.row, status: "created", id: d.id });
        }

        const counts: DealImportCounts = {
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
            resourceType: "Deal",
            resourceId: "csv-import",
            changes: { pipeline: pipeline.key, rows: `${input.firstRow}-${input.firstRow + input.rows.length - 1}`, mode: input.mode, tag, ...counts },
          });
        }
        return { results, counts };
      },
      { timeoutMs: 60_000 },
    );
  },
};
