import { PipelineSettings } from "@/components/settings/pipeline-settings";
import { requireTenant } from "@/server/auth/context";
import { SettingsService } from "@/server/services/settings.service";

export const metadata = { title: "Pipelines · Settings" };

export default async function PipelinesSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  return <PipelineSettings slug={ctx.slug} pipelines={await SettingsService.pipelines(ctx)} />;
}
