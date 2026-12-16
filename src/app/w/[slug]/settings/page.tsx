import { EmailLog } from "@/components/settings/email-log";
import { GeneralForm } from "@/components/settings/general-form";
import { WorkspaceData } from "@/components/settings/workspace-data";
import { hasRole } from "@/lib/rbac";
import { requireTenant } from "@/server/auth/context";
import { EmailService } from "@/server/services/email.service";
import { SettingsService } from "@/server/services/settings.service";
import { RETENTION_DAYS, WorkspaceAdminService } from "@/server/services/workspace-admin.service";

export default async function GeneralSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  // The layout renders the "for admins" panel; don't load (or fail on) admin-only data meanwhile.
  if (!hasRole(ctx.role, "ADMIN")) return null;
  const [initial, demo, email] = await Promise.all([SettingsService.general(ctx), WorkspaceAdminService.demoCounts(ctx), EmailService.overview(ctx)]);
  return (
    <div className="grid grid-cols-1 gap-6">
      <GeneralForm slug={ctx.slug} initial={initial} />
      <EmailLog {...email} timezone={initial.timezone} />
      <WorkspaceData slug={ctx.slug} demo={demo} isOwner={ctx.role === "OWNER"} retentionDays={RETENTION_DAYS} />
    </div>
  );
}
