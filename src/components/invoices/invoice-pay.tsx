"use client";

import { CreditCard, Loader2, Lock } from "lucide-react";
import { useState, useTransition } from "react";
import type { PaymentProviderKey } from "@/lib/payments";
import { startInvoicePaymentAction } from "@/server/actions/payment.actions";

const LABEL: Record<PaymentProviderKey, string> = { stripe: "Pay by card", paypal: "Pay with PayPal" };

/**
 * "Pay now" on an invoice's public share page (docs/02 §6m). Sends the client to Stripe Checkout or
 * PayPal; they come back via /api/payments/return/<id>. Light styling to match the paper look.
 */
export function InvoicePay({ token, providers, amount, title, workspace }: { token: string; providers: PaymentProviderKey[]; amount: string; title: string; workspace: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<PaymentProviderKey | null>(null);
  const [pending, start] = useTransition();

  const pay = (provider: PaymentProviderKey) => {
    setError(null);
    setBusy(provider);
    start(async () => {
      let r: Awaited<ReturnType<typeof startInvoicePaymentAction>>;
      try {
        r = await startInvoicePaymentAction(token, provider);
      } catch {
        r = { ok: false, error: "The connection failed. Check your network and try again." };
      }
      if (r.ok) {
        window.location.assign(r.data.url);
        return; // keep the spinner while the browser leaves
      }
      setBusy(null);
      setError(r.error);
    });
  };

  return (
    <section aria-labelledby="pay-h" className="mb-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm print:hidden" data-invoice-pay>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="pay-h" className="text-base font-semibold">Pay this {title.toLowerCase()} online</h2>
        <p className="text-lg font-semibold tabular-nums" data-pay-amount>{amount}</p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {providers.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => pay(p)}
            disabled={pending}
            data-pay-provider={p}
            className={
              p === "stripe"
                ? "inline-flex h-10 items-center gap-2 rounded-md bg-neutral-900 px-5 text-sm font-medium text-white hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:opacity-60"
                : "inline-flex h-10 items-center gap-2 rounded-md bg-[#FFC439] px-5 text-sm font-medium text-[#111] hover:bg-[#f2b630] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:opacity-60"
            }
          >
            {busy === p ? <Loader2 className="size-4 animate-spin" aria-hidden /> : p === "stripe" ? <CreditCard className="size-4" aria-hidden /> : null}
            {LABEL[p]}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <p className="mt-3 flex items-center gap-1.5 text-xs text-neutral-500">
        <Lock className="size-3.5" aria-hidden /> You&apos;ll pay on {providers.length > 1 ? "Stripe's or PayPal's" : providers[0] === "stripe" ? "Stripe's" : "PayPal's"} secure page. {workspace} never sees your card details.
      </p>
    </section>
  );
}
