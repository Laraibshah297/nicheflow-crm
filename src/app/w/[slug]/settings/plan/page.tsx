import { PlanUsage } from "@/components/settings/plan-usage";
import { siteConfig } from "@/config/site";
import { requireTenant } from "@/server/auth/context";
import { can } from "@/lib/rbac";
import { PaymentService } from "@/server/services/payment.service";
import { PlanService } from "@/server/services/plan.service";

export const metadata = { title: "Plan & usage · Settings" };

export default async function PlanSettingsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ payment?: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const [o, history] = await Promise.all([PlanService.overview(ctx.tenantId), PaymentService.planHistory(ctx)]);
  return (
    <PlanUsage
      slug={ctx.slug}
      supportEmail={siteConfig().supportEmail}
      billing={{
        providers: PaymentService.platformProviders(),
        canPay: can(ctx.role, "workspace.billing"),
        noEndDate: o.status === "active" && o.until === null,
        history,
        result: (await searchParams).payment ?? null,
      }}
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
