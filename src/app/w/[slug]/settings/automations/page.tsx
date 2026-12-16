import { AutomationSettings } from "@/components/settings/automation-settings";
import { requireTenant } from "@/server/auth/context";
import { AutomationService } from "@/server/services/automation.service";
import { SettingsService } from "@/server/services/settings.service";

export const metadata = { title: "Automations · Settings" };

export default async function AutomationsSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const [automations, pipelines, fields] = await Promise.all([AutomationService.list(ctx), SettingsService.pipelines(ctx), SettingsService.fields(ctx)]);
  return <AutomationSettings slug={ctx.slug} automations={automations} pipelines={pipelines} fields={fields} />;
}
