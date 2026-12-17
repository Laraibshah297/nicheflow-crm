import type { Metadata } from "next";
import Link from "next/link";
import { googleEnabled } from "@/auth";
import { GoogleButton } from "@/components/auth/google-button";
import { LoginForm } from "@/components/auth/login-form";
import { redirectIfSignedIn } from "../redirect-if-signed-in";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; reset?: string; changed?: string; signedout?: string }> }) {
  const { callbackUrl, reset, changed, signedout } = await searchParams;
  await redirectIfSignedIn(callbackUrl);
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Welcome back</h1>
        <p className="mt-1 text-sm text-muted-foreground">Sign in to your workspace.</p>
      </div>
      {changed === "1" && (
        <p role="status" className="rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">Password changed and every device signed out. Sign in with your new password.</p>
      )}
      {signedout === "1" && (
        <p role="status" className="rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">You were signed out on every device.</p>
      )}
      {reset === "1" && (
        <p role="status" className="rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">Password changed. Sign in with your new password.</p>
      )}
      {googleEnabled && (
        <>
          <GoogleButton callbackUrl={callbackUrl} />
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}
      <LoginForm callbackUrl={callbackUrl} />
      <Link href="/forgot-password" className="-mt-3 justify-self-end text-sm text-muted-foreground hover:text-foreground hover:underline" data-forgot-link>
        Forgot password?
      </Link>
      <p className="text-sm text-muted-foreground">
        New to NicheFlow?{" "}
        <Link href={callbackUrl ? `/signup?callbackUrl=${encodeURIComponent(callbackUrl)}` : "/signup"} className="font-medium text-primary hover:underline">Create an account</Link>
      </p>
    </div>
  );
}
