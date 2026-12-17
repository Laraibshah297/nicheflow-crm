"use client";

import { CreditCard, ExternalLink } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { removePaymentSettingsAction, savePaymentSettingsAction } from "@/server/actions/payment.actions";
import { ConfirmButton, CopyButton, fieldError, SettingsSection, StatusLine, useRunner } from "./kit";

export type PaymentSettingsData = {
  currency: string;
  paypalSupportsCurrency: boolean;
  stripe: { keyHint: string; live: boolean; webhook: boolean } | null;
  paypal: { clientIdHint: string; mode: "live" | "sandbox" } | null;
  stripeWebhookUrl: string;
};

function Connected({ on, test }: { on: boolean; test?: boolean }) {
  if (!on) return <Badge variant="outline">Not connected</Badge>;
  return <Badge variant={test ? "secondary" : "lime"}>{test ? "Connected · test mode" : "Connected"}</Badge>;
}

function StripeForm({ slug, data }: { slug: string; data: PaymentSettingsData }) {
  const { run, pending, status } = useRunner();
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const s = data.stripe;
  return (
    <SettingsSection
      title="Stripe (cards, Apple Pay, Google Pay)"
      description={<>Clients pay on Stripe&apos;s checkout page and the money goes to your Stripe account. The invoice is marked paid automatically.</>}
      actions={<Connected on={Boolean(s)} test={s ? !s.live : false} />}
      id="stripe-h"
    >
      <form
        className="grid grid-cols-1 gap-4"
        data-payments-stripe
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => savePaymentSettingsAction(slug, { provider: "stripe", secretKey, webhookSecret }), {
            success: "Stripe connected.",
            onOk: () => {
              setSecretKey("");
              setWebhookSecret("");
            },
          });
        }}
      >
        <FormField id="stripe-key" label="Secret key" error={fieldError(status, "secretKey")} hint={s ? `Saved: ${s.keyHint}. Leave blank to keep it.` : "Stripe → Developers → API keys. A restricted key with Checkout Sessions write access works too."}>
          <Input id="stripe-key" type="password" autoComplete="off" spellCheck={false} placeholder={s ? s.keyHint : "sk_live_…"} value={secretKey} onChange={(e) => setSecretKey(e.target.value)} />
        </FormField>
        <div className="grid grid-cols-1 gap-2 rounded-lg border border-dashed p-3 text-sm">
          <p className="font-medium">Webhook (recommended)</p>
          <p className="text-muted-foreground">
            Payments are confirmed when the client returns from Stripe. A webhook also catches clients who close the tab early. In Stripe → Developers → Webhooks, add this endpoint with the events
            {" "}<code className="break-all rounded bg-muted px-1">checkout.session.completed</code> and <code className="break-all rounded bg-muted px-1">checkout.session.async_payment_succeeded</code>, then paste its signing secret below.
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 text-xs" data-stripe-webhook-url>{data.stripeWebhookUrl}</code>
            <CopyButton text={data.stripeWebhookUrl} label="Copy URL" />
          </div>
          <FormField id="stripe-whsec" label="Signing secret" error={fieldError(status, "webhookSecret")} hint={s?.webhook ? "Saved. Leave blank to keep it." : "Starts with whsec_."}>
            <Input id="stripe-whsec" type="password" autoComplete="off" spellCheck={false} placeholder={s?.webhook ? "••••••••" : "whsec_…"} value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} />
          </FormField>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending}>{s ? "Save" : "Connect Stripe"}</Button>
          {s && <ConfirmButton label="Disconnect" confirmLabel="Disconnect Stripe" disabled={pending} onConfirm={() => void run(() => removePaymentSettingsAction(slug, "stripe"), { success: "Stripe disconnected." })} />}
          <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline">
            Open Stripe <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
        <StatusLine status={status} />
      </form>
    </SettingsSection>
  );
}

function PayPalForm({ slug, data }: { slug: string; data: PaymentSettingsData }) {
  const { run, pending, status } = useRunner();
  const p = data.paypal;
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [mode, setMode] = useState<"live" | "sandbox">(p?.mode ?? "live");
  return (
    <SettingsSection
      title="PayPal"
      description="Clients pay with their PayPal account or a card through PayPal. The money goes to your PayPal business account."
      actions={<Connected on={Boolean(p)} test={p?.mode === "sandbox"} />}
      id="paypal-h"
    >
      <form
        className="grid grid-cols-1 gap-4"
        data-payments-paypal
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => savePaymentSettingsAction(slug, { provider: "paypal", clientId, clientSecret, mode }), {
            success: "PayPal connected.",
            onOk: () => setClientSecret(""),
          });
        }}
      >
        {!data.paypalSupportsCurrency && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm" data-paypal-currency-warning>
            PayPal doesn&apos;t accept {data.currency}, this workspace&apos;s currency, so the PayPal button stays hidden on {data.currency} invoices. Stripe accepts it.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          In PayPal Developer → Apps &amp; Credentials, create a REST app (Live, or Sandbox to test) and copy its Client ID and Secret.
          {p && <> Saved Client ID: <code className="rounded bg-muted px-1">{p.clientIdHint}</code>. Paste it again to change other fields.</>}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="paypal-id" label="Client ID" error={fieldError(status, "clientId")}>
            <Input id="paypal-id" autoComplete="off" spellCheck={false} value={clientId} onChange={(e) => setClientId(e.target.value)} />
          </FormField>
          <FormField id="paypal-secret" label="Secret" error={fieldError(status, "clientSecret")} hint={p ? "Leave blank to keep the saved one (same Client ID)." : undefined}>
            <Input id="paypal-secret" type="password" autoComplete="off" spellCheck={false} value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} />
          </FormField>
          <FormField id="paypal-mode" label="Mode">
            <NativeSelect id="paypal-mode" value={mode} onChange={(e) => setMode(e.target.value === "sandbox" ? "sandbox" : "live")}>
              <option value="live">Live (real payments)</option>
              <option value="sandbox">Sandbox (testing)</option>
            </NativeSelect>
          </FormField>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending || clientId.trim().length < 10}>{p ? "Save" : "Connect PayPal"}</Button>
          {p && <ConfirmButton label="Disconnect" confirmLabel="Disconnect PayPal" disabled={pending} onConfirm={() => void run(() => removePaymentSettingsAction(slug, "paypal"), { success: "PayPal disconnected." })} />}
          <a href="https://developer.paypal.com/dashboard/applications" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline">
            Open PayPal Developer <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
        <StatusLine status={status} />
      </form>
    </SettingsSection>
  );
}

/** Settings → Payments (docs/02 §6m): the workspace's own accounts for invoice payments. */
export function PaymentSettings({ slug, data }: { slug: string; data: PaymentSettingsData }) {
  const any = Boolean(data.stripe || data.paypal);
  return (
    <div className="grid grid-cols-1 gap-6" data-payment-settings>
      <div className="flex items-start gap-3 rounded-xl border bg-card p-4 text-sm sm:p-5">
        <CreditCard className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <p className="text-muted-foreground">
          {any
            ? "Open invoices now show a Pay button on their share link and in the email you send. When a client pays, the invoice turns Paid, its timeline notes the payment and the invoice.paid webhook fires."
            : "Connect Stripe and/or PayPal to let clients pay invoices online from the link you send them. Keys are stored encrypted and never shown again; refunds are made in Stripe or PayPal."}
        </p>
      </div>
      <StripeForm slug={slug} data={data} />
      <PayPalForm slug={slug} data={data} />
    </div>
  );
}
