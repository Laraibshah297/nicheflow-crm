import { LinkIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "@/components/auth/password-reset-forms";
import { AuthService } from "@/server/services/auth.service";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await AuthService.resetLinkFor(token);
  if (!link)
    return (
      <div className="grid gap-4" data-reset-invalid>
        <LinkIcon className="size-8 text-muted-foreground" aria-hidden />
        <h1 className="text-2xl font-semibold">This link no longer works</h1>
        <p className="text-sm text-muted-foreground">Reset links work once and expire after an hour. Ask for a new one and use the latest email.</p>
        <Link href="/forgot-password" className="text-sm font-medium text-primary hover:underline">Send a new link</Link>
      </div>
    );
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Choose a new password</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          For <span className="font-medium text-foreground">{link.email}</span>. You&apos;ll be signed out everywhere else.
        </p>
      </div>
      <ResetPasswordForm token={token} />
    </div>
  );
}
