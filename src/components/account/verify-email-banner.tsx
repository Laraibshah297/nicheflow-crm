"use client";

import { MailWarning } from "lucide-react";
import { useState, useTransition } from "react";
import { resendVerificationAction } from "@/server/actions/account.actions";

/** Shown in the workspace shell until the person confirms their email address. */
export function VerifyEmailBanner({ email }: { email: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div role="status" data-verify-banner className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm">
      <MailWarning className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
      <span className="min-w-0 flex-1">
        Confirm <span className="font-medium">{email}</span> to send invites and email invoices. Check your inbox for our link.
      </span>
      {msg ? (
        <span className="text-muted-foreground">{msg}</span>
      ) : (
        <button
          type="button"
          disabled={pending}
          className="font-medium underline underline-offset-4 disabled:opacity-60"
          data-verify-resend
          onClick={() =>
            start(async () => {
              const r = await resendVerificationAction();
              setMsg(r.ok ? (r.data.alreadyVerified ? "Already confirmed. Reload the page." : "Sent. Check your inbox.") : r.error);
            })
          }
        >
          Resend email
        </button>
      )}
    </div>
  );
}
