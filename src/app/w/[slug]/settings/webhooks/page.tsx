import { WebhookSettings } from "@/components/settings/webhook-settings";
import { requireTenant } from "@/server/auth/context";
import { WebhookService } from "@/server/services/webhook.service";

export const metadata = { title: "Webhooks · Settings" };

export default async function WebhooksSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const [endpoints, catalogue] = await Promise.all([WebhookService.list(ctx), WebhookService.catalogue(ctx)]);
  return <WebhookSettings slug={ctx.slug} endpoints={endpoints} catalogue={catalogue} />;
}
