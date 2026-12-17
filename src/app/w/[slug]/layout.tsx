import Link from "next/link";
import { NicheProvider } from "@/components/providers/niche-provider";
import { QueryProvider } from "@/components/providers/query-provider";
import { VerifyEmailBanner } from "@/components/account/verify-email-banner";
import { Logo } from "@/components/ui/logo";
import { CommandPalette, SearchTrigger } from "@/components/workspace/command-palette";
import { NotificationBell } from "@/components/workspace/notification-bell";
import { SidebarNav } from "@/components/workspace/sidebar";
import { ThemeToggle } from "@/components/workspace/theme-toggle";
import { UserMenu } from "@/components/workspace/user-menu";
import { WorkspaceSwitcher } from "@/components/workspace/workspace-switcher";
import { requireTenant } from "@/server/auth/context";
import { userRepository } from "@/server/repositories/user.repository";
import { AccountService } from "@/server/services/account.service";
import { WorkspaceService } from "@/server/services/workspace.service";

export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug); // 404 for non-members
  const [config, workspaces, user, verified] = await Promise.all([
    WorkspaceService.getConfig(ctx),
    WorkspaceService.listForUser(ctx.userId),
    userRepository.findById(ctx.userId),
    AccountService.isVerified(ctx.userId),
  ]);
  const current = workspaces.find((w) => w.slug === ctx.slug)!;

  return (
    <NicheProvider
      value={{
        workspace: { slug: ctx.slug, name: ctx.name, currency: ctx.currency, timezone: ctx.timezone },
        niche: ctx.niche,
        role: ctx.role,
        terminology: ctx.terminology,
        config,
      }}
    >
      <QueryProvider>
        <div className="flex min-h-dvh">
          <aside className="sticky top-0 z-30 hidden h-dvh w-64 shrink-0 flex-col gap-4 border-r bg-sidebar p-3 md:flex">
            <Link href="/app" className="px-2 pt-1" aria-label="NicheFlow home"><Logo /></Link>
            <WorkspaceSwitcher current={current} workspaces={workspaces} />
            <div className="flex items-center gap-2">
              <SearchTrigger className="flex-1" />
              <NotificationBell />
            </div>
            <div className="flex-1 overflow-y-auto"><SidebarNav /></div>
            <div className="flex justify-end"><ThemeToggle /></div>
            {user && <UserMenu name={user.name} email={user.email} />}
          </aside>
          <div className="min-w-0 flex-1">
            <header className="relative border-b px-4 py-3 md:hidden">
              <NotificationBell className="absolute right-[5.25rem] top-2.5" align="right" />
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between">
                  <Logo />
                  <span className="rounded-md border px-2.5 py-1 text-sm">Menu</span>
                </summary>
                <div className="mt-3 grid gap-3">
                  <WorkspaceSwitcher current={current} workspaces={workspaces} />
                  <SearchTrigger />
                  <SidebarNav />
                  <div className="flex justify-end"><ThemeToggle /></div>
                  {user && <UserMenu name={user.name} email={user.email} />}
                </div>
              </details>
            </header>
            {user && !verified && <VerifyEmailBanner email={user.email} />}
            <main className="mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">{children}</main>
            <CommandPalette />
          </div>
        </div>
      </QueryProvider>
    </NicheProvider>
  );
}
