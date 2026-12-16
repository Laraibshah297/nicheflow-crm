"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { cancelPublicBookingAction } from "@/server/actions/public-booking.actions";

/** Two-step cancel on the manage page: open → optional reason → confirm. */
export function CancelBooking({ token, noun }: { token: string; noun: string }) {
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const lower = noun.toLowerCase();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-5 rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium hover:bg-neutral-50" data-manage-cancel>
        Cancel {lower}
      </button>
    );
  }
  return (
    <form
      className="mt-5 grid gap-3 rounded-lg border border-red-200 bg-red-50/50 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await cancelPublicBookingAction(token, { reason });
          if (!r.ok) return setError(r.error);
          router.refresh();
        });
      }}
    >
      <label htmlFor={`${uid}-r`} className="text-sm font-medium">Reason <span className="font-normal text-neutral-500">(optional)</span></label>
      <textarea id={`${uid}-r`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-neutral-900" />
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className="inline-flex items-center gap-2 rounded-md bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60" data-manage-confirm-cancel>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />} Yes, cancel it
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium hover:bg-neutral-50">Keep {lower}</button>
      </div>
    </form>
  );
}
