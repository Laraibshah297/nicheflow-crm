"use server";

import { cookies } from "next/headers";
import { LAST_WORKSPACE_COOKIE } from "@/lib/constants";
import { WorkspaceAdminService } from "@/server/services/workspace-admin.service";
import { settingsAction } from "./_settings";

/** "Clear sample data" (ADMIN+): removes onboarding sample records and everything linked to them. */
export async function clearDemoDataAction(slug: string) {
  return settingsAction(slug, "settings.general", (ctx) => WorkspaceAdminService.clearDemo(ctx));
}

/** Owner only, with the slug typed as confirmation. Members lose access immediately. */
export async function deleteWorkspaceAction(slug: string, confirm: string) {
  const res = await settingsAction(slug, "workspace.delete", async (ctx) => {
    const r = await WorkspaceAdminService.deleteWorkspace(ctx, String(confirm ?? ""));
    return { purgeAfter: r.purgeAfter.toISOString() };
  });
  if (res.ok) {
    const jar = await cookies();
    if (jar.get(LAST_WORKSPACE_COOKIE)?.value === slug) jar.delete(LAST_WORKSPACE_COOKIE);
  }
  return res;
}
