"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import type { ActionResult } from "@/lib/utils";
import { requireCapability, requireTenantForAction } from "@/server/auth/context";
import { PaymentService } from "@/server/services/payment.service";
import { toActionError } from "./_result";
import { settingsAction } from "./_settings";

type Settings = Awaited<ReturnType<typeof PaymentService.settings>>;

/** Settings → Payments: connect (and test) the workspace's Stripe or PayPal account. ADMIN+. */
export async function savePaymentSettingsAction(slug: string, input: unknown): Promise<ActionResult<Settings>> {
  return settingsAction(slug, "settings.payments", (ctx) => PaymentService.saveSettings(ctx, input));
}

export async function removePaymentSettingsAction(slug: string, provider: string): Promise<ActionResult<Settings>> {
  return settingsAction(slug, "settings.payments", (ctx) => PaymentService.removeSettings(ctx, provider));
}

/** Settings → Plan & usage: start a hosted checkout for a plan period. Owners only. */
export async function startPlanCheckoutAction(slug: string, input: unknown): Promise<ActionResult<{ url: string }>> {
  try {
    const ctx = await requireTenantForAction(String(slug));
    requireCapability(ctx, "workspace.billing");
    const { url } = await PaymentService.startPlanCheckout(ctx, input);
    return { ok: true, data: { url } };
  } catch (e) {
    return toActionError(e);
  }
}

/** Public (no session): a client starts paying an invoice from its share link. Rate limited per IP. */
export async function startInvoicePaymentAction(token: string, provider: string): Promise<ActionResult<{ url: string }>> {
  try {
    const { url } = await PaymentService.startInvoiceCheckout(String(token), provider, clientIp(await headers()));
    return { ok: true, data: { url } };
  } catch (e) {
    return toActionError(e);
  }
}
