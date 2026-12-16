import "server-only";
import { unstable_cache } from "next/cache";
import { AnalyticsService, type AnalyticsScope } from "@/server/services/analytics.service";

/**
 * Dashboard KPIs are cached 60 s per tenant (docs/02 §5) and invalidated by tag on record writes.
 * Per-user data (my tasks, checklist) is never cached here.
 */
export const kpiTag = (tenantId: string) => `kpi:${tenantId}`;

export function getCachedDashboard(scope: AnalyticsScope) {
  return unstable_cache(() => AnalyticsService.dashboard(scope), ["dashboard", scope.tenantId, scope.timezone], {
    revalidate: 60,
    tags: [kpiTag(scope.tenantId)],
  })();
}
