import { z } from "zod";
import { decryptSecret } from "@/lib/crypto";
import type { PaymentProviderKey } from "@/lib/payments";
import type { GatewayCreds } from "./gateways";

/**
 * `Tenant.paymentConfig`: the workspace's own Stripe / PayPal accounts for invoice payments.
 * Secrets are AES-256-GCM encrypted (`ENCRYPTION_KEY`); hints are what the UI shows.
 */
export const storedPaymentConfigSchema = z.object({
  stripe: z.object({ keyEnc: z.string(), keyHint: z.string(), live: z.boolean(), webhookEnc: z.string().nullable().optional() }).optional(),
  paypal: z.object({ clientId: z.string(), secretEnc: z.string(), mode: z.enum(["live", "sandbox"]) }).optional(),
});
export type StoredPaymentConfig = z.infer<typeof storedPaymentConfigSchema>;

export function readPaymentConfig(raw: unknown): StoredPaymentConfig {
  const r = storedPaymentConfigSchema.safeParse(raw ?? {});
  return r.success ? r.data : {};
}

const decrypt = (enc: string) => {
  try {
    return decryptSecret(enc);
  } catch {
    return null; // ENCRYPTION_KEY changed: treat as not connected
  }
};

export function tenantCreds(raw: unknown, provider: PaymentProviderKey): GatewayCreds | null {
  const cfg = readPaymentConfig(raw);
  if (provider === "stripe") {
    const key = cfg.stripe ? decrypt(cfg.stripe.keyEnc) : null;
    return key ? { provider: "stripe", secretKey: key } : null;
  }
  const secret = cfg.paypal ? decrypt(cfg.paypal.secretEnc) : null;
  return cfg.paypal && secret ? { provider: "paypal", clientId: cfg.paypal.clientId, clientSecret: secret, mode: cfg.paypal.mode } : null;
}

/** Providers a workspace's clients can pay its invoices with (no decryption: config presence only). */
export function tenantProviders(raw: unknown): PaymentProviderKey[] {
  const cfg = readPaymentConfig(raw);
  return [...(cfg.stripe ? (["stripe"] as const) : []), ...(cfg.paypal ? (["paypal"] as const) : [])];
}

export function tenantStripeWebhookSecret(raw: unknown): string | null {
  const enc = readPaymentConfig(raw).stripe?.webhookEnc;
  return enc ? decrypt(enc) : null;
}
