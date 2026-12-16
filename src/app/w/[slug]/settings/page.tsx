import { GeneralForm } from "@/components/settings/general-form";
import { requireTenant } from "@/server/auth/context";
import { SettingsService } from "@/server/services/settings.service";

export default async function GeneralSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const initial = await SettingsService.general(ctx);
  return <GeneralForm slug={ctx.slug} initial={initial} />;
}
