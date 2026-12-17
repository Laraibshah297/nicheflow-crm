import { PlanUsage } from "@/components/settings/plan-usage";
import { siteConfig } from "@/config/site";
import { requireTenant } from "@/server/auth/context";
import { PlanService } from "@/server/services/plan.service";

export const metadata = { title: "Plan & usage · Settings" };

export default async function PlanSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const o = await PlanService.overview(ctx.tenantId);
  return (
    <PlanUsage
      slug={ctx.slug}
      supportEmail={siteConfig().supportEmail}
      data={{
        planName: o.plan.name,
        assignedName: o.assigned === "business" ? "Business" : o.assigned === "pro" ? "Pro" : "Free",
        status: o.status,
        until: o.until?.toISOString() ?? null,
        daysLeft: o.daysLeft,
        features: o.plan.features,
        usage: o.usage,
      }}
    />
  );
}
