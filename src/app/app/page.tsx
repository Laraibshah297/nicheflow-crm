import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LAST_WORKSPACE_COOKIE } from "@/lib/constants";
import { requireUser } from "@/server/auth/context";
import { WorkspaceService } from "@/server/services/workspace.service";

/** Post-login router: last-used workspace → first workspace → onboarding. */
export default async function AppEntry() {
  const userId = await requireUser();
  const workspaces = await WorkspaceService.listForUser(userId);
  if (workspaces.length === 0) redirect("/onboarding");
  const last = (await cookies()).get(LAST_WORKSPACE_COOKIE)?.value;
  const target = workspaces.find((w) => w.slug === last) ?? workspaces[0];
  redirect(`/w/${target.slug}`);
}
