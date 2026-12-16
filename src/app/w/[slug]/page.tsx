import type { Metadata } from "next";
import { KpiGrid } from "@/components/dashboard/kpi-grid";
import { MyTasks } from "@/components/dashboard/my-tasks";
import { PipelineChart } from "@/components/dashboard/pipeline-chart";
import { SampleDataBanner } from "@/components/dashboard/sample-data-banner";
import { SetupChecklist } from "@/components/dashboard/setup-checklist";
import { CLINICAL_NICHES, CLINICAL_NOTICE } from "@/lib/constants";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { hasRole } from "@/lib/rbac";
import { createTranslator } from "@/lib/terminology";
import { requireTenant } from "@/server/auth/context";
import { getCachedDashboard } from "@/server/cache/dashboard";
import { AnalyticsService } from "@/server/services/analytics.service";
import { WorkspaceAdminService } from "@/server/services/workspace-admin.service";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: ctx.name };
}

/**
 * Niche-adaptive dashboard (PRD §6). KPIs come from the tenant's own KpiDefinitions evaluated by
 * AnalyticsService (cached 60 s, invalidated on writes); "my tasks" and the checklist are per user.
 */
export default async function WorkspaceDashboard({ params }: { params: Promise<{ slug: string }> }) {
  const ctx = await requireTenant((await params).slug);
  const t = createTranslator(ctx.terminology);
  const scope = { tenantId: ctx.tenantId, timezone: ctx.timezone };
  const isAdmin = hasRole(ctx.role, "ADMIN");

  const [dashboard, tasks, checklist, demo] = await Promise.all([
    getCachedDashboard(scope),
    AnalyticsService.myTasks({ ...scope, membershipId: ctx.membershipId }),
    isAdmin ? AnalyticsService.checklist(scope) : Promise.resolve(null),
    isAdmin ? WorkspaceAdminService.demoCounts(ctx) : Promise.resolve(null),
  ]);
  const showChecklist = checklist && !Object.values(checklist).every(Boolean);
  const updated = new Intl.DateTimeFormat(undefined, { timeZone: ctx.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(dashboard.generatedAt));

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm text-muted-foreground">Overview</p>
          <h1 className="text-3xl font-semibold">{ctx.name}</h1>
        </div>
        <p className="text-xs text-muted-foreground">Updated {updated} · {ctx.timezone}</p>
      </div>

      {demo && demo.entities > 0 && <SampleDataBanner slug={ctx.slug} count={demo.entities} entityPlural={t("entity.plural")} />}

      {showChecklist && <SetupChecklist done={checklist} slug={ctx.slug} t={t} />}

      <KpiGrid kpis={dashboard.kpis} currency={ctx.currency} />

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="rounded-xl border bg-card p-4 lg:col-span-3">
          {dashboard.pipeline ? <PipelineChart pipeline={dashboard.pipeline} /> : <p className="text-sm text-muted-foreground">No pipeline yet.</p>}
        </div>
        <div className="rounded-xl border bg-card p-4 lg:col-span-2">
          <MyTasks tasks={tasks} />
        </div>
      </div>

      <div className="rounded-xl border bg-card p-4">
        <TrendChart trend={dashboard.trend} />
      </div>

      {CLINICAL_NICHES.includes(ctx.niche) && <p className="text-xs text-muted-foreground" data-clinical-notice>{CLINICAL_NOTICE}</p>}
    </div>
  );
}
