import { Prisma } from "@prisma/client";
import { addDaysIso, DEFAULT_PERIOD_FIELD, PERIOD_FIELDS, periodRange } from "@/lib/kpi";
import { prisma } from "@/lib/prisma";
import type { CustomCondition, KpiFilter, KpiMetric, KpiSource } from "@/types/blueprint";

/**
 * KPI DSL → SQL (docs/02 §3.4). Every metric compiles to ONE parameterised aggregate over a single
 * source table, always filtered by tenantId and soft deletes. Values from the definition (keys,
 * stage keys, custom values) are bind parameters; only whitelisted identifiers are inlined.
 */

export type EvalContext = {
  tenantId: string;
  timezone: string;
  now: Date;
  /** "YYYY-MM-DD" in the tenant's timezone — date-only custom fields are compared to it. */
  today: string;
  /** Pipeline that `stageKeys` refer to when a metric names no pipeline. */
  defaultPipelineKey?: string;
};

/** A definition that can't be evaluated (bad field for its source, etc.). Shown per card, not thrown. */
export class KpiDefinitionError extends Error {}

type Leaf = Exclude<KpiMetric, { kind: "ratio" }>;

/** UTC instant → the timestamp(3)-without-time-zone columns Prisma writes, independent of session TZ. */
const ts = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

const FROM: Record<KpiSource, Prisma.Sql> = {
  entity: Prisma.sql`entities x`,
  deal: Prisma.sql`deals x
    JOIN entities e ON e.id = x."entityId" AND e."deletedAt" IS NULL
    JOIN pipeline_stages s ON s.id = x."stageId"
    JOIN pipelines p ON p.id = x."pipelineId"`,
  booking: Prisma.sql`bookings x`,
  task: Prisma.sql`tasks x`,
  invoice: Prisma.sql`invoices x`,
};
const SOFT_DELETE: Record<KpiSource, boolean> = { entity: true, deal: true, booking: true, task: false, invoice: false };
const HAS_CUSTOM: Record<KpiSource, boolean> = { entity: true, deal: true, booking: true, task: false, invoice: false };

/** Whitelisted timestamp columns (identifiers are never taken from the definition verbatim). */
const COLUMN: Record<string, Prisma.Sql> = {
  createdAt: Prisma.raw(`x."createdAt"`),
  closedAt: Prisma.raw(`x."closedAt"`),
  startsAt: Prisma.raw(`x."startsAt"`),
  issuedAt: Prisma.raw(`x."issuedAt"`),
  dueAt: Prisma.raw(`x."dueAt"`),
  paidAt: Prisma.raw(`x."paidAt"`),
};

function customCondition(c: CustomCondition, today: string): Prisma.Sql {
  const json = Prisma.sql`(x."customData" -> ${c.key})`;
  const text = Prisma.sql`(x."customData" ->> ${c.key})`;
  const num = Prisma.sql`(CASE WHEN jsonb_typeof(${json}) = 'number' THEN ${text}::numeric END)`;
  const isDate = Prisma.sql`(${text} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}')`;
  const day = Prisma.sql`left(${text}, 10)`;
  const eq = (v: unknown) =>
    Prisma.sql`(${json} = ${JSON.stringify(v)}::jsonb OR (jsonb_typeof(${json}) = 'array' AND ${json} @> ${JSON.stringify([v])}::jsonb))`;

  switch (c.op) {
    case "eq":
      return eq(c.value);
    case "neq":
      return Prisma.sql`NOT COALESCE(${eq(c.value)}, false)`;
    case "in": {
      const values = (Array.isArray(c.value) ? c.value : [c.value]).map(String);
      return Prisma.sql`(${text} = ANY(${values}::text[]))`;
    }
    case "gte":
    case "lte": {
      const op = Prisma.raw(c.op === "gte" ? ">=" : "<=");
      return typeof c.value === "number" ? Prisma.sql`(${num} ${op} ${c.value})` : Prisma.sql`(${text} ${op} ${String(c.value)})`;
    }
    case "exists":
      return Prisma.sql`(${json} IS NOT NULL AND ${json} <> 'null'::jsonb AND ${text} <> '' AND ${json} <> '[]'::jsonb)`;
    case "overdue":
      return Prisma.sql`(${isDate} AND ${day} < ${today})`;
    case "not_overdue":
      return Prisma.sql`(${isDate} AND ${day} >= ${today})`;
    case "due_within_days": {
      const days = Number(c.value);
      if (!Number.isFinite(days) || days < 0) throw new KpiDefinitionError(`due_within_days needs a number of days (${c.key})`);
      return Prisma.sql`(${isDate} AND ${day} >= ${today} AND ${day} <= ${addDaysIso(today, Math.floor(days))})`;
    }
  }
}

function whereClause(source: KpiSource, f: KpiFilter | undefined, c: EvalContext): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`x."tenantId" = ${c.tenantId}`];
  if (SOFT_DELETE[source]) parts.push(Prisma.sql`x."deletedAt" IS NULL`);
  if (!f) return Prisma.join(parts, " AND ");

  const dealOnly = (name: string) => {
    if (source !== "deal") throw new KpiDefinitionError(`"${name}" only applies to deals`);
  };
  if (f.status) {
    dealOnly("status");
    parts.push(Prisma.sql`x.status::text = ${f.status.toUpperCase()}`);
  }
  if (f.pipelineKey || f.stageKeys?.length) {
    dealOnly(f.pipelineKey ? "pipelineKey" : "stageKeys");
    const pipelineKey = f.pipelineKey ?? c.defaultPipelineKey;
    if (pipelineKey) parts.push(Prisma.sql`p.key = ${pipelineKey}`);
    if (f.stageKeys?.length) parts.push(Prisma.sql`s.key = ANY(${f.stageKeys}::text[])`);
  }
  if (f.period) {
    const field = f.periodField ?? DEFAULT_PERIOD_FIELD[source];
    if (!PERIOD_FIELDS[source].includes(field)) throw new KpiDefinitionError(`${source} has no "${field}" to apply a period to`);
    const { from, to } = periodRange(f.period, c.timezone, c.now);
    parts.push(Prisma.sql`${COLUMN[field]} >= ${ts(from)} AND ${COLUMN[field]} < ${ts(to)}`);
  }
  if (f.bookingStatus?.length) {
    if (source !== "booking") throw new KpiDefinitionError(`"bookingStatus" only applies to bookings`);
    parts.push(Prisma.sql`x.status::text = ANY(${f.bookingStatus}::text[])`);
  }
  if (f.invoiceKind || f.invoiceStatus?.length) {
    if (source !== "invoice") throw new KpiDefinitionError(`invoice filters only apply to invoices`);
    if (f.invoiceKind) parts.push(Prisma.sql`x.kind::text = ${f.invoiceKind}`);
    if (f.invoiceStatus?.length) parts.push(Prisma.sql`x.status::text = ANY(${f.invoiceStatus}::text[])`);
  }
  if (f.completed !== undefined) {
    if (source !== "task") throw new KpiDefinitionError(`"completed" only applies to tasks`);
    parts.push(f.completed ? Prisma.sql`x."completedAt" IS NOT NULL` : Prisma.sql`x."completedAt" IS NULL`);
  }
  if (f.custom?.length) {
    if (!HAS_CUSTOM[source]) throw new KpiDefinitionError(`${source} has no custom fields`);
    for (const cond of f.custom) parts.push(customCondition(cond, c.today));
  }
  return Prisma.join(parts, " AND ");
}

function aggregate(m: Leaf): Prisma.Sql {
  if (m.kind === "count") return Prisma.sql`count(*)::float8`;
  let expr: Prisma.Sql;
  if (m.field === "value") expr = Prisma.sql`x.value`;
  else if (m.field === "weighted_value") expr = Prisma.sql`(x.value * s.probability / 100.0)`;
  else if (m.field === "total") expr = Prisma.sql`x.total`;
  else {
    const key = m.field.slice("custom.".length);
    expr = Prisma.sql`(CASE WHEN jsonb_typeof(x."customData" -> ${key}) = 'number' THEN (x."customData" ->> ${key})::numeric END)`;
  }
  return m.kind === "sum" ? Prisma.sql`COALESCE(sum(${expr}), 0)::float8` : Prisma.sql`avg(${expr})::float8`;
}

/** SQL for one non-ratio metric (exported for tests). */
export function compileMetric(m: Leaf, c: EvalContext): Prisma.Sql {
  return Prisma.sql`SELECT ${aggregate(m)} AS v FROM ${FROM[m.source]} WHERE ${whereClause(m.source, m.where, c)}`;
}

export const analyticsRepository = {
  async evaluate(m: Leaf, c: EvalContext): Promise<number | null> {
    const [row] = await prisma.$queryRaw<{ v: number | null }[]>(compileMetric(m, c));
    return row?.v ?? null;
  },

  /** Count, value and weighted value per stage of one pipeline. */
  stageBreakdown(tenantId: string, pipelineId: string) {
    return prisma.$queryRaw<{ stageId: string; count: number; value: number; weighted: number }[]>(Prisma.sql`
      SELECT s.id AS "stageId",
             count(x.id)::float8 AS count,
             COALESCE(sum(x.value), 0)::float8 AS value,
             COALESCE(sum(x.value * s.probability / 100.0), 0)::float8 AS weighted
      FROM pipeline_stages s
      LEFT JOIN deals x ON x."stageId" = s.id AND x."tenantId" = ${tenantId} AND x."deletedAt" IS NULL
        AND EXISTS (SELECT 1 FROM entities e WHERE e.id = x."entityId" AND e."deletedAt" IS NULL)
      WHERE s."tenantId" = ${tenantId} AND s."pipelineId" = ${pipelineId}
      GROUP BY s.id`);
  },

  /** Per local day since `from`: new entities, new deals, and won value (by close date). */
  async daily(tenantId: string, timezone: string, from: Date) {
    // Timezone is a bind parameter; the column is a fixed identifier.
    const day = (col: string) => Prisma.sql`to_char(((${Prisma.raw(col)} AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::date, 'YYYY-MM-DD')`;
    const [entities, deals, won] = await Promise.all([
      prisma.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
        SELECT ${day(`"createdAt"`)} AS day, count(*)::float8 AS n FROM entities
        WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL AND "createdAt" >= ${ts(from)} GROUP BY 1`),
      prisma.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
        SELECT ${day(`"createdAt"`)} AS day, count(*)::float8 AS n FROM deals
        WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL AND "createdAt" >= ${ts(from)} GROUP BY 1`),
      prisma.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
        SELECT ${day(`"closedAt"`)} AS day, COALESCE(sum(value), 0)::float8 AS n FROM deals
        WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL AND status = 'WON' AND "closedAt" >= ${ts(from)} GROUP BY 1`),
    ]);
    return { entities, deals, won };
  },

  /** Open tasks assigned to one member that are overdue or due before `until`. */
  myTasks(tenantId: string, membershipId: string, until: Date) {
    return prisma.task.findMany({
      where: { tenantId, assigneeId: membershipId, completedAt: null, dueAt: { lt: until } },
      orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
      take: 8,
      include: { entity: { select: { id: true, name: true } }, deal: { select: { id: true, title: true, pipeline: { select: { key: true } } } } },
    });
  },

  /** Onboarding checklist signals. Demo provisioning writes none of these. */
  async checklist(tenantId: string) {
    const [record, move, field, webhook] = await Promise.all([
      prisma.auditLog.count({ where: { tenantId, action: "create", resourceType: "Entity" } }),
      prisma.auditLog.count({ where: { tenantId, action: "stage_change" } }),
      prisma.customFieldDefinition.count({ where: { tenantId, isSystem: false } }),
      prisma.webhookEndpoint.count({ where: { tenantId } }),
    ]);
    return { record: record > 0, move: move > 0, field: field > 0, webhook: webhook > 0 };
  },
};
