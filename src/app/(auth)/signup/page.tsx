import type { Metadata } from "next";
import Link from "next/link";
import { googleEnabled } from "@/auth";
import { GoogleButton } from "@/components/auth/google-button";
import { SignUpForm } from "@/components/auth/signup-form";
import { redirectIfSignedIn } from "../redirect-if-signed-in";

export const metadata: Metadata = { title: "Create account" };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string }> }) {
  const { callbackUrl } = await searchParams;
  await redirectIfSignedIn(callbackUrl);
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Create your account</h1>
        <p className="mt-1 text-sm text-muted-foreground">Then pick your industry — your CRM sets itself up.</p>
      </div>
      {googleEnabled && <GoogleButton callbackUrl={callbackUrl ?? "/onboarding"} />}
      <SignUpForm callbackUrl={callbackUrl} />
      <p className="text-xs text-muted-foreground" data-signup-legal>
        By creating an account you agree to our{" "}
        <Link href="/terms" className="underline underline-offset-2 hover:text-foreground">Terms of Service</Link> and{" "}
        <Link href="/privacy" className="underline underline-offset-2 hover:text-foreground">Privacy Policy</Link>.
      </p>
      <p className="text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href={callbackUrl ? `/login?callbackUrl=${encodeURIComponent(callbackUrl)}` : "/login"} className="font-medium text-primary hover:underline">Sign in</Link>
      </p>
    </div>
  );
}
