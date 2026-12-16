import { allDayInstant } from "@/lib/tasks";
import { addDaysIso, todayIn, zonedToUtc } from "@/lib/time";
import type { Prisma } from "@prisma/client";
import { getBlueprint } from "@/config/niches";
import { addDays, resolveDemoData } from "@/lib/demo-values";
import { validateBlueprint } from "@/lib/validation/blueprint";
import { provisioningRepository as repo } from "@/server/repositories/provisioning.repository";
import type { Tx } from "@/server/repositories/transaction";
import type { NicheBlueprint } from "@/types/blueprint";

export interface ProvisionOptions {
  /** Seed sample records (the onboarding "Load demo data" toggle). */
  demoData: boolean;
  /** Workspace IANA zone: demo bookings land at their blueprint hour in local time. */
  timezone?: string;
  /** Membership that owns demo records + authors demo notes. */
  ownerMembershipId: string;
  /** Injected clock for deterministic tests. */
  now?: Date;
}

export interface ProvisionSummary {
  pipelines: number;
  stages: number;
  fields: number;
  kpis: number;
  automations: number;
  demo: { entities: number; deals: number; bookings: number; invoices: number };
}

const json = (v: unknown) => v as Prisma.InputJsonValue;

/** Throws with every problem listed if the blueprint is invalid (custom/imported JSON). */
export function assertValidBlueprint(bp: unknown): asserts bp is NicheBlueprint {
  const errors = validateBlueprint(bp);
  if (errors.length) throw new Error(`Invalid blueprint:\n- ${errors.join("\n- ")}`);
}

/**
 * BlueprintService — materialises a NicheBlueprint into a tenant's own rows.
 * Must be called inside a transaction (TenantService.createWorkspace / seed provide one).
 * See docs/02-ARCHITECTURE.md §3.1.
 */
export const BlueprintService = {
  get: getBlueprint,

  async provision(tx: Tx, tenantId: string, bp: NicheBlueprint, opts: ProvisionOptions): Promise<ProvisionSummary> {
    assertValidBlueprint(bp);
    const now = opts.now ?? new Date();

    // 1. Pipelines + stages → lookup map "pipelineKey/stageKey" → stage row
    const stageMap = new Map<string, { id: string; pipelineId: string; isWon: boolean; isLost: boolean }>();
    let stageCount = 0;
    for (const [pi, p] of bp.pipelines.entries()) {
      const pipeline = await repo.upsertPipeline(tx, tenantId, {
        key: p.key,
        name: p.name,
        position: pi,
        isDefault: Boolean(p.isDefault),
      });
      const stages = await repo.createStages(
        tx,
        tenantId,
        pipeline.id,
        p.stages.map((s, si) => ({
          key: s.key,
          name: s.name,
          color: s.color ?? "#71717A",
          probability: s.probability,
          position: si,
          isWon: Boolean(s.isWon),
          isLost: Boolean(s.isLost),
        })),
      );
      for (const s of stages) stageMap.set(`${p.key}/${s.key}`, s);
      stageCount += stages.length;
    }
    const defaultPipelineKey = (bp.pipelines.find((p) => p.isDefault) ?? bp.pipelines[0]).key;

    // 2. Custom field definitions (position is per target)
    const posByTarget: Record<string, number> = {};
    await repo.createFieldDefinitions(
      tx,
      tenantId,
      bp.fields.map((f) => ({
        target: f.target,
        key: f.key,
        label: f.label,
        type: f.type,
        options: f.options ? json(f.options) : undefined,
        validation: f.validation ? json(f.validation) : undefined,
        required: Boolean(f.required),
        placeholder: f.placeholder,
        helpText: f.helpText,
        section: f.section,
        position: (posByTarget[f.target] = (posByTarget[f.target] ?? -1) + 1),
        showOnCard: Boolean(f.showOnCard),
        filterable: Boolean(f.filterable),
        isSystem: true,
      })),
    );

    // 3. KPIs + automations
    await repo.createKpis(
      tx,
      tenantId,
      bp.kpis.map((k, i) => ({ key: k.key, label: k.label, metric: json(k.metric), format: k.format, icon: k.icon, position: i })),
    );
    await repo.createAutomations(
      tx,
      tenantId,
      bp.automations.map((a) => ({ key: a.key, name: a.name, trigger: json(a.trigger), action: json(a.action) })),
    );

    const summary: ProvisionSummary = {
      pipelines: bp.pipelines.length,
      stages: stageCount,
      fields: bp.fields.length,
      kpis: bp.kpis.length,
      automations: bp.automations.length,
      demo: { entities: 0, deals: 0, bookings: 0, invoices: 0 },
    };

    // 4. Demo records (only into an empty workspace, so retries never duplicate)
    if (opts.demoData && !(await repo.hasEntities(tx, tenantId))) {
      summary.demo = await seedDemo(tx, tenantId, bp, stageMap, defaultPipelineKey, opts.ownerMembershipId, now, opts.timezone ?? "UTC");
    }

    await repo.createAuditLog(tx, tenantId, {
      actorId: opts.ownerMembershipId,
      action: "provision",
      resourceType: "Tenant",
      resourceId: tenantId,
      changes: json({ niche: bp.key, version: bp.version, demoData: opts.demoData, summary }),
    });

    return summary;
  },
};

async function seedDemo(
  tx: Tx,
  tenantId: string,
  bp: NicheBlueprint,
  stageMap: Map<string, { id: string; pipelineId: string; isWon: boolean; isLost: boolean }>,
  defaultPipelineKey: string,
  ownerId: string,
  now: Date,
  tz: string,
): Promise<ProvisionSummary["demo"]> {
  const counts = { entities: 0, deals: 0, bookings: 0, invoices: 0 };
  const positionInStage = new Map<string, number>();
  const activities: Omit<Prisma.ActivityCreateManyInput, "tenantId">[] = [];
  const invoices: Omit<Prisma.InvoiceCreateManyInput, "tenantId">[] = [];
  let invoiceNo = 1000;

  for (const [ei, e] of bp.demo.entities.entries()) {
    const entityCreatedAt = addDays(now, -Math.max(...(e.deals ?? []).map((d) => d.createdDaysAgo ?? 0), ei));
    const entity = await repo.createEntity(tx, tenantId, {
      kind: e.kind ?? "PERSON",
      name: e.name,
      email: e.email,
      phone: e.phone,
      tags: e.tags ?? [],
      source: e.source ?? "demo",
      ownerId,
      customData: json(resolveDemoData(e.customData, now)),
      createdAt: entityCreatedAt,
    });
    counts.entities++;
    activities.push({ type: "SYSTEM", entityId: entity.id, body: `${bp.terminology.entity.singular} created`, occurredAt: entityCreatedAt });
    for (const note of e.notes ?? []) {
      activities.push({ type: "NOTE", entityId: entity.id, authorId: ownerId, body: note, occurredAt: entityCreatedAt });
    }

    for (const d of e.deals ?? []) {
      const pipelineKey = d.pipelineKey ?? defaultPipelineKey;
      const stage = stageMap.get(`${pipelineKey}/${d.stageKey}`);
      if (!stage) throw new Error(`Demo deal "${d.title}" references unknown stage ${pipelineKey}/${d.stageKey}`);

      const createdAt = addDays(now, -(d.createdDaysAgo ?? 0));
      const closed = stage.isWon || stage.isLost;
      // Close roughly a third of the way back so MTD/90d KPIs have data
      const closedAt = closed ? addDays(now, -Math.floor((d.createdDaysAgo ?? 0) / 3)) : null;
      const pos = (positionInStage.get(stage.id) ?? 0) + 1000;
      positionInStage.set(stage.id, pos);

      const deal = await repo.createDeal(tx, tenantId, {
        pipelineId: stage.pipelineId,
        stageId: stage.id,
        entityId: entity.id,
        title: d.title,
        value: d.value,
        status: stage.isWon ? "WON" : stage.isLost ? "LOST" : "OPEN",
        position: pos,
        ownerId,
        closedAt,
        customData: json(resolveDemoData(d.customData, now)),
        createdAt,
      });
      counts.deals++;
      activities.push({
        type: "STAGE_CHANGE",
        entityId: entity.id,
        dealId: deal.id,
        body: `${bp.terminology.deal.singular} created in stage`,
        meta: json({ toStageKey: d.stageKey }),
        occurredAt: createdAt,
      });

      if (stage.isWon && d.value > 0) {
        const issuedAt = closedAt ?? now;
        invoices.push({
          kind: "INVOICE",
          number: `INV-${invoiceNo++}`,
          entityId: entity.id,
          dealId: deal.id,
          status: "PAID",
          lineItems: json([{ description: d.title, quantity: 1, unitPrice: d.value }]),
          subtotal: d.value,
          tax: 0,
          total: d.value,
          issuedAt,
          dueAt: addDays(issuedAt, 14),
          paidAt: issuedAt,
        });
      }
    }

    for (const b of e.bookings ?? []) {
      const start = zonedToUtc(addDaysIso(todayIn(tz, now), b.inDays), `${String(b.hour).padStart(2, "0")}:00`, tz);
      await repo.createBooking(tx, tenantId, {
        entityId: entity.id,
        title: b.title,
        startsAt: start,
        endsAt: new Date(start.getTime() + b.durationMinutes * 60_000),
        resource: b.resource,
        status: b.inDays < 0 ? "COMPLETED" : "SCHEDULED",
        assigneeId: ownerId,
        customData: json(resolveDemoData(b.customData, now)),
      });
      counts.bookings++;
    }
  }

  await repo.createActivities(tx, tenantId, activities);
  await repo.createInvoices(tx, tenantId, invoices);
  counts.invoices = invoices.length;
  await repo.createTasks(tx, tenantId, [
    { title: `Review your demo ${bp.terminology.entity.plural.toLowerCase()}`, dueAt: allDayInstant(addDays(now, 1).toISOString().slice(0, 10)), assigneeId: ownerId, priority: "LOW" },
    { title: "Connect your first webhook (Settings → Webhooks)", dueAt: allDayInstant(addDays(now, 3).toISOString().slice(0, 10)), assigneeId: ownerId, priority: "MEDIUM" },
  ]);

  return counts;
}
