import { PlanFeatureNotice } from "@/components/settings/plan-usage";
import { WebhookSettings } from "@/components/settings/webhook-settings";
import { requireTenant } from "@/server/auth/context";
import { PlanService } from "@/server/services/plan.service";
import { WebhookService } from "@/server/services/webhook.service";

export const metadata = { title: "Webhooks · Settings" };

export default async function WebhooksSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const [endpoints, catalogue, blocked] = await Promise.all([WebhookService.list(ctx), WebhookService.catalogue(ctx), PlanService.featureBlock(undefined, ctx.tenantId, "webhooks")]);
  return (
    <div className="grid grid-cols-1 gap-6">
      {blocked && <PlanFeatureNotice slug={ctx.slug} message={`${blocked} No events are sent to existing endpoints until then.`} />}
      <WebhookSettings slug={ctx.slug} endpoints={endpoints} catalogue={catalogue} />
    </div>
  );
}
