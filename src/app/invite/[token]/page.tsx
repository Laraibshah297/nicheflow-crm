import type { Metadata } from "next";
import Link from "next/link";
import { AcceptInviteButton } from "@/components/settings/accept-invite";
import { Logo } from "@/components/ui/logo";
import { getUserId } from "@/server/auth/context";
import { userRepository } from "@/server/repositories/user.repository";
import { MemberService } from "@/server/services/member.service";

export const metadata: Metadata = { title: "Join workspace", robots: { index: false } };
export const dynamic = "force-dynamic";

const roleLabel = (r: string) => r.charAt(0) + r.slice(1).toLowerCase();

/** Public page: the token is the capability. Accepting requires signing in as the invited email. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [invite, userId] = await Promise.all([MemberService.preview(token), getUserId()]);
  const user = userId ? await userRepository.findById(userId) : null;
  const here = `/invite/${encodeURIComponent(token)}`;

  let body: React.ReactNode;
  if (invite.status === "invalid") {
    body = (
      <>
        <h1 className="text-2xl font-semibold">This invitation link isn&apos;t valid</h1>
        <p className="text-sm text-muted-foreground">It may have been revoked or replaced by a newer link. Ask the person who invited you to send a new one.</p>
      </>
    );
  } else if (invite.status !== "pending") {
    body = (
      <>
        <h1 className="text-2xl font-semibold">{invite.status === "expired" ? "This invitation has expired" : "This invitation was already used"}</h1>
        <p className="text-sm text-muted-foreground">
          {invite.status === "expired" ? `Ask an admin of ${invite.workspace} for a new link.` : <>If that was you, <Link className="text-primary hover:underline" href={`/w/${invite.slug}`}>open {invite.workspace}</Link>.</>}
        </p>
      </>
    );
  } else {
    const matches = user?.email?.toLowerCase() === invite.email.toLowerCase();
    body = (
      <>
        <div className="grid gap-1">
          <p className="text-sm text-muted-foreground">You&apos;re invited to join</p>
          <h1 className="text-2xl font-semibold">{invite.workspace}</h1>
          <p className="text-sm text-muted-foreground">as <strong className="text-foreground">{roleLabel(invite.role)}</strong> · for {invite.email}</p>
        </div>
        {!user ? (
          <div className="grid gap-2">
            <Link href={`/signup?callbackUrl=${encodeURIComponent(here)}`} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">Create an account</Link>
            <Link href={`/login?callbackUrl=${encodeURIComponent(here)}`} className="text-center text-sm text-primary hover:underline">I already have an account</Link>
            <p className="text-xs text-muted-foreground">Use {invite.email} — the invitation only works for that address.</p>
          </div>
        ) : matches ? (
          <AcceptInviteButton token={token} workspace={invite.workspace} />
        ) : (
          <p className="rounded-md border border-destructive/40 p-3 text-sm">
            You&apos;re signed in as {user.email}, but this invitation is for {invite.email}. Sign out and sign in with that email to accept it.
          </p>
        )}
      </>
    );
  }

  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="grid w-full max-w-sm gap-6">
        <Link href="/" aria-label="NicheFlow home"><Logo /></Link>
        {body}
      </div>
    </main>
  );
}
