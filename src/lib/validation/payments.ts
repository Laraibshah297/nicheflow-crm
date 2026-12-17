import { z } from "zod";
import { PAYABLE_PLANS, PAYMENT_PROVIDERS, PLAN_PERIODS } from "@/lib/payments";

/** Settings → Payments (the workspace's own keys for invoice payments). Blank secret = keep the saved one. */
export const stripeSettingsSchema = z.object({
  provider: z.literal("stripe"),
  secretKey: z.union([
    z.literal(""),
    z.string().trim().regex(/^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/, { error: "Paste a secret key (sk_live_…) or restricted key (rk_live_…) from Stripe → Developers → API keys." }),
  ]).default(""),
  webhookSecret: z.union([
    z.literal(""),
    z.string().trim().regex(/^whsec_[A-Za-z0-9+/=_-]{10,}$/, { error: "The signing secret starts with whsec_." }),
  ]).default(""),
});

export const paypalSettingsSchema = z.object({
  provider: z.literal("paypal"),
  clientId: z.string().trim().min(10, { error: "Paste the Client ID from PayPal Developer → Apps & Credentials." }).max(200),
  clientSecret: z.union([z.literal(""), z.string().trim().min(10, { error: "Paste the app's Secret." }).max(200)]).default(""),
  mode: z.enum(["live", "sandbox"]).default("live"),
});

export const paymentSettingsSchema = z.discriminatedUnion("provider", [stripeSettingsSchema, paypalSettingsSchema]);
export type PaymentSettingsInput = z.input<typeof paymentSettingsSchema>;

export const planCheckoutSchema = z.object({
  plan: z.enum(PAYABLE_PLANS),
  months: z.union(PLAN_PERIODS.map((m) => z.literal(m)) as [z.ZodLiteral<1>, z.ZodLiteral<12>]),
  provider: z.enum(PAYMENT_PROVIDERS),
});
export type PlanCheckoutInput = z.infer<typeof planCheckoutSchema>;
