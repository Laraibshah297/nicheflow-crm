"use client";

import { Check, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { confirmPublicBookingAction } from "@/server/actions/public-booking.actions";

/** "I'll be there" on the manage page: SCHEDULED → CONFIRMED. */
export function ConfirmBooking({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-2">
      <button
        type="button"
        disabled={pending}
        data-manage-confirm
        onClick={() => {
          setError(null);
          start(async () => {
            const r = await confirmPublicBookingAction(token);
            if (!r.ok) return setError(r.error);
            router.refresh();
          });
        }}
        className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
      >
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} I&apos;ll be there
      </button>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    </div>
  );
}
