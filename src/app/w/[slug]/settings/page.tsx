import { GeneralForm } from "@/components/settings/general-form";
import { WorkspaceData } from "@/components/settings/workspace-data";
import { requireTenant } from "@/server/auth/context";
import { SettingsService } from "@/server/services/settings.service";
import { RETENTION_DAYS, WorkspaceAdminService } from "@/server/services/workspace-admin.service";

export default async function GeneralSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const [initial, demo] = await Promise.all([SettingsService.general(ctx), WorkspaceAdminService.demoCounts(ctx)]);
  return (
    <div className="grid grid-cols-1 gap-6">
      <GeneralForm slug={ctx.slug} initial={initial} />
      <WorkspaceData slug={ctx.slug} demo={demo} isOwner={ctx.role === "OWNER"} retentionDays={RETENTION_DAYS} />
    </div>
  );
}
