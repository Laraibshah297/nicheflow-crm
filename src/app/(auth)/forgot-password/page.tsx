import { MailCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/components/auth/password-reset-forms";
import { RESET_TTL_MINUTES } from "@/server/services/auth.service";

export const metadata: Metadata = { title: "Reset password" };

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ sent?: string; email?: string }> }) {
  const { sent, email } = await searchParams;
  if (sent === "1")
    return (
      <div className="grid gap-4" data-reset-sent>
        <MailCheck className="size-8 text-primary" aria-hidden />
        <h1 className="text-2xl font-semibold">Check your email</h1>
        <p className="text-sm text-muted-foreground">
          If an account uses that address, we&apos;ve sent it a link to choose a new password. The link works once, for {RESET_TTL_MINUTES} minutes.
          Nothing there after a few minutes? Check spam, or try again.
        </p>
        <p className="text-sm">
          <Link href="/forgot-password" className="font-medium text-primary hover:underline">Send another link</Link>
          {" · "}
          <Link href="/login" className="font-medium text-primary hover:underline">Back to sign in</Link>
        </p>
      </div>
    );
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Forgot your password?</h1>
        <p className="mt-1 text-sm text-muted-foreground">Enter your account&apos;s email and we&apos;ll send you a link to choose a new one.</p>
      </div>
      <ForgotPasswordForm email={typeof email === "string" ? email.slice(0, 254) : undefined} />
      <p className="text-sm text-muted-foreground">
        Remembered it? <Link href="/login" className="font-medium text-primary hover:underline">Sign in</Link>
      </p>
    </div>
  );
}
