"use client";

import { Check, Loader2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { respondToQuoteAction } from "@/server/actions/share.actions";

/**
 * Accept / decline form on a quote's public share page. Light, self-contained styling: the share
 * page is a printed-paper look, not the app theme.
 */
export function QuoteResponse({ token, title, validUntil }: { token: string; title: string; validUntil: string | null }) {
  const router = useRouter();
  const uid = useId();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const lower = title.toLowerCase();

  const submit = (decision: "accept" | "decline") => {
    setError(null);
    setNameError(null);
    if (name.trim().length < 2) {
      setNameError("Type your full name");
      document.getElementById(`${uid}-name`)?.focus();
      return;
    }
    setBusy(decision);
    start(async () => {
      const r = await respondToQuoteAction(token, { decision, name, note });
      setBusy(null);
      if (!r.ok) {
        if (r.fieldErrors?.name) setNameError(r.fieldErrors.name[0]);
        else setError(r.error);
        return;
      }
      router.refresh();
    });
  };

  const field = "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10";
  return (
    <section aria-labelledby={`${uid}-h`} className="mb-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm print:hidden" data-quote-response>
      <h2 id={`${uid}-h`} className="text-base font-semibold">Ready to go ahead?</h2>
      <p className="mt-1 text-sm text-neutral-600">
        Accept the {lower} below to confirm, or decline it. {validUntil ? `This ${lower} is valid until ${validUntil}.` : ""}
      </p>
      <form className="mt-4 grid gap-3" onSubmit={(e) => { e.preventDefault(); submit("accept"); }} noValidate>
        <div className="grid gap-1">
          <label htmlFor={`${uid}-name`} className="text-sm font-medium">Your full name</label>
          <input
            id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" className={field}
            aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? `${uid}-name-err` : undefined}
          />
          {nameError && <p id={`${uid}-name-err`} className="text-sm text-red-700">{nameError}</p>}
        </div>
        <div className="grid gap-1">
          <label htmlFor={`${uid}-note`} className="text-sm font-medium">Note <span className="font-normal text-neutral-500">(optional)</span></label>
          <textarea id={`${uid}-note`} value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} className={field} placeholder="Anything they should know?" />
        </div>
        {error && <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" disabled={pending} className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-60">
            {busy === "accept" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} Accept {lower}
          </button>
          <button type="button" disabled={pending} onClick={() => submit("decline")} className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60">
            {busy === "decline" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <X className="size-4" aria-hidden />} Decline
          </button>
        </div>
        <p className="text-xs text-neutral-500">Your name, your answer and the time are recorded and shared with the sender.</p>
      </form>
    </section>
  );
}
