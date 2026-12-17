import { headers } from "next/headers";
import { PlanFeatureNotice } from "@/components/settings/plan-usage";
import { PlanService } from "@/server/services/plan.service";
import { ApiKeySettings } from "@/components/settings/api-key-settings";
import { requireTenant } from "@/server/auth/context";
import { ApiKeyService, MAX_API_KEYS } from "@/server/services/api-key.service";

export const metadata = { title: "API · Settings" };

export default async function ApiSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const baseUrl = process.env.AUTH_URL?.replace(/\/$/, "") ?? `${proto}://${host}`;
  const blocked = await PlanService.featureBlock(undefined, ctx.tenantId, "api");
  return (
    <div className="grid grid-cols-1 gap-6">
      {blocked && <PlanFeatureNotice slug={ctx.slug} message={`${blocked} Existing keys get 403 until then.`} />}
      <ApiKeySettings slug={ctx.slug} keys={await ApiKeyService.list(ctx)} max={MAX_API_KEYS} baseUrl={baseUrl} />
    </div>
  );
}
