import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { DeleteAccount, PasswordForm, ProfileForm, SignOutEverywhere, TwoFactorPanel } from "@/components/account/account-forms";
import { Logo } from "@/components/ui/logo";
import { ThemeToggle } from "@/components/workspace/theme-toggle";
import { requireUser } from "@/server/auth/context";
import { AccountService } from "@/server/services/account.service";

export const metadata: Metadata = { title: "Account", robots: { index: false } };

function Section({ id, title, description, children, danger }: { id: string; title: string; description?: string; children: React.ReactNode; danger?: boolean }) {
  return (
    <section aria-labelledby={id} className={`rounded-xl border bg-card p-5 sm:p-6 ${danger ? "border-destructive/40" : "border-border"}`}>
      <h2 id={id} className="font-display text-lg font-semibold">
        {title}
      </h2>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

/** The signed-in person's own settings, shared by all their workspaces. */
export default async function AccountPage() {
  const userId = await requireUser();
  const [a, blockers] = await Promise.all([AccountService.overview(userId), AccountService.deletionBlockers(userId)]);
  return (
    <div className="min-h-dvh">
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-4 px-4">
          <Link href="/app" aria-label="NicheFlow home">
            <Logo />
          </Link>
          <Link href="/app" className="ml-auto flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden /> Back to workspace
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto grid max-w-3xl gap-6 px-4 py-8" data-account-page>
        <div>
          <h1 className="font-display text-2xl font-semibold">Your account</h1>
          <p className="mt-1 text-sm text-muted-foreground">These settings follow you into every workspace you belong to.</p>
        </div>
        <Section id="profile" title="Profile">
          <ProfileForm name={a.name ?? ""} email={a.email} verified={Boolean(a.emailVerified)} />
        </Section>
        <Section id="password" title="Password">
          <PasswordForm hasPassword={a.hasPassword} />
        </Section>
        <Section id="2fa" title="Two-factor sign-in" description={a.google ? "Applies when you sign in with your password. Google sign-in uses your Google account's own 2-step verification." : undefined}>
          {a.hasPassword ? (
            <TwoFactorPanel enabled={a.totpEnabled} recoveryCodesLeft={a.recoveryCodesLeft} />
          ) : (
            <p className="text-sm text-muted-foreground">You sign in with Google, so turn on 2-step verification in your Google account.</p>
          )}
        </Section>
        <Section id="sessions" title="Sessions">
          <SignOutEverywhere />
        </Section>
        <Section id="delete" title="Delete account" danger>
          <DeleteAccount hasPassword={a.hasPassword} blockers={blockers} />
        </Section>
      </main>
    </div>
  );
}
