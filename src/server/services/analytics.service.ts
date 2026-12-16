import { addDaysIso, kpiMetricSchema, metricPeriod, PERIOD_LABEL, todayIn, zonedMidnight } from "@/lib/kpi";
import { taskDue } from "@/lib/tasks";
import { analyticsRepository, KpiDefinitionError, type EvalContext } from "@/server/repositories/analytics.repository";
import { configRepository } from "@/server/repositories/config.repository";
import type { KpiFormat, KpiMetric } from "@/types/blueprint";

/** What analytics needs from the caller (TenantContext satisfies it). */
export type AnalyticsScope = { tenantId: string; timezone: string };

const TREND_DAYS = 30;

async function evaluate(m: KpiMetric, c: EvalContext): Promise<number | null> {
  if (m.kind !== "ratio") return analyticsRepository.evaluate(m, c);
  const [num, den] = await Promise.all([evaluate(m.numerator, c), evaluate(m.denominator, c)]);
  return num === null || !den ? null : num / den;
}

async function context(scope: AnalyticsScope, now: Date): Promise<EvalContext & { pipelines: Awaited<ReturnType<typeof configRepository.pipelinesWithStages>> }> {
  const pipelines = await configRepository.pipelinesWithStages(scope.tenantId);
  return {
    tenantId: scope.tenantId,
    timezone: scope.timezone,
    now,
    today: todayIn(scope.timezone, now),
    defaultPipelineKey: (pipelines.find((p) => p.isDefault) ?? pipelines[0])?.key,
    pipelines,
  };
}

/**
 * AnalyticsService (docs/02 §3.4): evaluates the tenant's KPI definitions plus the pipeline and
 * 30-day trend charts. Pure data out (numbers + ISO strings) so the result can be cached as JSON.
 */
export const AnalyticsService = {
  async kpis(scope: AnalyticsScope, now = new Date()) {
    const [defs, c] = await Promise.all([configRepository.kpiDefinitions(scope.tenantId), context(scope, now)]);
    return Promise.all(
      defs.map(async (d) => {
        const base = { key: d.key, label: d.label, format: d.format as KpiFormat, icon: d.icon };
        const parsed = kpiMetricSchema.safeParse(d.metric);
        if (!parsed.success) return { ...base, value: null, caption: null, error: "This KPI's definition is invalid." };
        const period = metricPeriod(parsed.data);
        try {
          return { ...base, value: await evaluate(parsed.data, c), caption: period ? PERIOD_LABEL[period] : null, error: null };
        } catch (e) {
          if (e instanceof KpiDefinitionError) return { ...base, value: null, caption: null, error: e.message };
          throw e;
        }
      }),
    );
  },

  async dashboard(scope: AnalyticsScope, now = new Date()) {
    const c = await context(scope, now);
    const pipeline = c.pipelines.find((p) => p.key === c.defaultPipelineKey);
    const firstDay = addDaysIso(c.today, -(TREND_DAYS - 1));
    const [y, m, d] = firstDay.split("-").map(Number);
    const [kpis, breakdown, daily] = await Promise.all([
      AnalyticsService.kpis(scope, now),
      pipeline ? analyticsRepository.stageBreakdown(scope.tenantId, pipeline.id) : Promise.resolve([]),
      analyticsRepository.daily(scope.tenantId, scope.timezone, zonedMidnight(y, m, d, scope.timezone)),
    ]);

    const byStage = new Map(breakdown.map((r) => [r.stageId, r]));
    const toMap = (rows: { day: string; n: number }[]) => new Map(rows.map((r) => [r.day, r.n]));
    const [entities, deals, won] = [toMap(daily.entities), toMap(daily.deals), toMap(daily.won)];
    const trend = Array.from({ length: TREND_DAYS }, (_, i) => {
      const day = addDaysIso(firstDay, i);
      return { day, entities: entities.get(day) ?? 0, deals: deals.get(day) ?? 0, won: won.get(day) ?? 0 };
    });

    return {
      kpis,
      pipeline: pipeline
        ? {
            name: pipeline.name,
            key: pipeline.key,
            stages: pipeline.stages.map((s) => ({
              key: s.key,
              name: s.name,
              color: s.color,
              isWon: s.isWon,
              isLost: s.isLost,
              count: byStage.get(s.id)?.count ?? 0,
              value: byStage.get(s.id)?.value ?? 0,
              weighted: byStage.get(s.id)?.weighted ?? 0,
            })),
          }
        : null,
      trend,
      today: c.today,
      generatedAt: now.toISOString(),
    };
  },

  /** The signed-in member's open tasks that are overdue or due within the next 7 local days. */
  async myTasks(scope: AnalyticsScope & { membershipId: string }, now = new Date()) {
    const today = todayIn(scope.timezone, now);
    const [y, m, d] = addDaysIso(today, 8).split("-").map(Number);
    const rows = await analyticsRepository.myTasks(scope.tenantId, scope.membershipId, zonedMidnight(y, m, d, scope.timezone));
    return rows.map((t) => {
      const due = taskDue(t.dueAt, t.dueAllDay, scope.timezone, now);
      return {
        id: t.id,
        title: t.title,
        priority: t.priority,
        dueDate: due.date,
        dueTime: due.time,
        when: due.when === "none" || due.when === "later" ? ("soon" as const) : due.when,
        entity: t.entity,
        deal: t.deal ? { id: t.deal.id, title: t.deal.title, pipelineKey: t.deal.pipeline.key } : null,
      } as const;
    });
  },

  checklist: (scope: AnalyticsScope) => analyticsRepository.checklist(scope.tenantId),
};

export type Dashboard = Awaited<ReturnType<typeof AnalyticsService.dashboard>>;
export type KpiResult = Dashboard["kpis"][number];
export type MyTask = Awaited<ReturnType<typeof AnalyticsService.myTasks>>[number];
