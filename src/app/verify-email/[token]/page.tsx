import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";
import { AccountService } from "@/server/services/account.service";

export const metadata: Metadata = { title: "Confirm email", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Opened from the confirmation email. Works signed in or out; the token is single use. */
export default async function VerifyEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await AccountService.verifyEmail(token);
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm text-center" data-verify-result={r ? "ok" : "invalid"}>
        <Link href="/" className="mb-8 inline-block">
          <Logo />
        </Link>
        {r ? (
          <>
            <h1 className="text-2xl font-semibold">Email confirmed</h1>
            <p className="mt-2 text-sm text-muted-foreground">Thanks. {r.email} is confirmed, so you can invite your team and email invoices.</p>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold">This link has expired</h1>
            <p className="mt-2 text-sm text-muted-foreground">It may already have been used. Sign in and send a new one from the banner or your account page.</p>
          </>
        )}
        <Button className="mt-6" asChild>
          <Link href="/app">Go to my workspace</Link>
        </Button>
      </div>
    </main>
  );
}
