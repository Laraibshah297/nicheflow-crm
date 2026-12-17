import type { Payment } from "@prisma/client";
import { isPlanKey, PLANS, PRICE_CURRENCY } from "@/config/plans";
import { siteConfig } from "@/config/site";
import { decryptSecret, encryptSecret, sha256Hex } from "@/lib/crypto";
import { appLink, isEmailAddress, renderEmail } from "@/lib/email";
import { formatMoney } from "@/lib/format";
import { log, serializeError } from "@/lib/log";
import {
  extendPlanUntil, fromDbProvider, isPaymentProvider, keyHint, PAYABLE_PLANS, planPeriodPrice, PROVIDER_NAME, providerSupports, toDbProvider, toMinor,
  type PayablePlan, type PaymentResult,
} from "@/lib/payments";
import { can, ForbiddenError } from "@/lib/rbac";
import { paymentSettingsSchema, planCheckoutSchema } from "@/lib/validation/payments";
import type { NicheKey, Terminology } from "@/types/blueprint";
import type { ServiceContext } from "@/types/context";
import { activityRepository } from "@/server/repositories/activity.repository";
import { emailRepository } from "@/server/repositories/email.repository";
import { invoiceRepository } from "@/server/repositories/invoice.repository";
import { memberRepository } from "@/server/repositories/member.repository";
import { paymentRepository } from "@/server/repositories/payment.repository";
import { planRepository } from "@/server/repositories/plan.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import { readPaymentConfig, tenantCreds, tenantStripeWebhookSecret, type StoredPaymentConfig } from "@/server/payments/config";
import { verifyStripeSignature } from "@/server/payments/stripe-signature";
import { gateways, GatewayError, platformCreds, platformProviders, type CheckResult, type GatewayCreds } from "@/server/payments/gateways";
import { AuditService } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { invoicePayload, SHARE_TOKEN_RE } from "./invoice.service";
import { NotificationService } from "./notification.service";
import { RateLimiter } from "./rate-limit.service";
import { toJson, WebhookService } from "./webhook.service";

/** Invoice statuses a client can pay online. */
export const PAYABLE_INVOICE_STATUSES = ["DRAFT", "SENT", "OVERDUE"] as const;
const isPayableStatus = (s: string) => (PAYABLE_INVOICE_STATUSES as readonly string[]).includes(s);

const HOUR = 3_600_000;
/** Pending checkouts are re-checked by the cron for this long, then given up on. */
export const PENDING_WINDOW_MS = 48 * HOUR;

type TenantFacts = NonNullable<Awaited<ReturnType<typeof paymentRepository.tenantForPayment>>>;

const returnUrl = (id: string) => appLink(`/api/payments/return/${id}`);
const cancelUrl = (id: string) => appLink(`/api/payments/return/${id}?cancel=1`);
const money = (amount: number | string, currency: string, zone = "UTC") => formatMoney(Number(amount), { currency, timezone: zone }, 2);

function credsFor(p: Payment, paymentConfig: unknown): GatewayCreds | null {
  const provider = fromDbProvider(p.provider);
  return p.purpose === "PLAN" ? platformCreds(provider) : tenantCreds(paymentConfig, provider);
}

/** Create the hosted checkout for a stored Payment and remember the provider's id. */
async function begin(tenantId: string, p: Payment, creds: GatewayCreds, details: { description: string; brandName: string; customerEmail?: string | null }) {
  try {
    const out = await gateways.make(creds).checkout({
      reference: p.id,
      amountMinor: toMinor(p.amount.toString(), p.currency),
      currency: p.currency,
      description: details.description,
      brandName: details.brandName,
      returnUrl: returnUrl(p.id),
      cancelUrl: cancelUrl(p.id),
      customerEmail: details.customerEmail && isEmailAddress(details.customerEmail) ? details.customerEmail : null,
    });
    await paymentRepository.setRef(tenantId, p.id, out.ref);
    return { url: out.url, paymentId: p.id };
  } catch (e) {
    await paymentRepository.close(tenantId, p.id, "FAILED", e instanceof GatewayError ? e.message.slice(0, 300) : "Could not start the checkout.");
    if (e instanceof GatewayError) throw new ValidationError(e.message);
    log.error("payment.checkout_failed", { payment: p.id, error: serializeError(e) });
    throw new ValidationError("Could not start the payment. Try again in a moment.");
  }
}

/** Owners and admins: who hears about payments that need a human. */
async function admins(tenantId: string) {
  return (await memberRepository.list(tenantId)).filter((m) => m.role === "OWNER" || m.role === "ADMIN");
}

async function applyPlan(tx: Tx, p: Payment, t: TenantFacts, now: Date) {
  if (!isPlanKey(p.plan) || !(PAYABLE_PLANS as readonly string[]).includes(p.plan)) {
    await paymentRepository.setNote(tx, p.tenantId, p.id, "Unknown plan; not applied.");
    return;
  }
  const plan = p.plan as PayablePlan;
  const months = Math.min(Math.max(p.months ?? 1, 1), 36);
  await planRepository.lockTenant(tx, p.tenantId);
  const cur = await planRepository.planFields(tx, p.tenantId);
  if (!cur) return;
  const planUntil = extendPlanUntil(cur, plan, months, now);
  const via = PROVIDER_NAME[fromDbProvider(p.provider)];
  await planRepository.setPlan(tx, p.tenantId, { plan, planUntil, planTrial: false, planNote: `Paid online · ${via} · ${p.providerRef ?? p.id}` });
  await AuditService.recordSystem(tx, p.tenantId, {
    action: "plan_change",
    resourceType: "Tenant",
    resourceId: p.tenantId,
    changes: {
      by: "online payment",
      payment: p.id,
      provider: via,
      amount: `${p.amount.toString()} ${p.currency}`,
      from: { plan: cur.plan, until: cur.planUntil?.toISOString() ?? null, trial: cur.planTrial },
      to: { plan, until: planUntil.toISOString(), trial: false },
    },
  });
  const until = planUntil.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const support = siteConfig().supportEmail;
  const mail = renderEmail(`Payment received: ${PLANS[plan].name} for ${t.name} until ${until}`, {
    eyebrow: t.name,
    heading: `Thank you: ${PLANS[plan].name} is active until ${until}`,
    paragraphs: [
      `We received ${money(p.amount.toString(), p.currency)} via ${via} for ${months === 1 ? "1 month" : `${months} months`} of ${PLANS[plan].name}.`,
      `Questions about this payment? Write to ${support}.`,
    ],
    facts: [["Workspace", t.name], ["Plan", PLANS[plan].name], ["Paid until", until], ["Reference", p.providerRef ?? p.id]],
    cta: { label: "See plan and usage", url: appLink(`/w/${t.slug}/settings/plan`) },
  });
  for (const o of await planRepository.ownerEmails(p.tenantId)) {
    if (isEmailAddress(o.user.email)) await emailRepository.enqueue(tx, p.tenantId, { kind: "plan.paid", to: o.user.email, replyTo: support.includes("example.com") ? null : support, ...mail });
  }
}

async function applyInvoice(tx: Tx, p: Payment, t: TenantFacts, r: CheckResult, now: Date) {
  const terms = t.terminology as unknown as Terminology;
  const noun = terms.invoice.singular;
  const via = PROVIDER_NAME[fromDbProvider(p.provider)];
  const amount = money(p.amount.toString(), p.currency, t.timezone);
  const inv = p.invoiceId ? await invoiceRepository.findById(p.tenantId, p.invoiceId, tx) : null;
  const notifyAll = async (membershipIds: string[], title: string, body: string, path: string, facts: Array<[string, string]>) => {
    for (const membershipId of membershipIds) {
      await NotificationService.notify(tx, { tenantId: p.tenantId, actorMembershipId: null, membershipId, type: "invoice.paid", title, body, path, facts, ctaLabel: `Open ${noun.toLowerCase()}` });
    }
  };

  const problem = !inv
    ? `the ${noun.toLowerCase()} was deleted`
    : inv.status === "PAID"
      ? `the ${noun.toLowerCase()} was already paid`
      : !isPayableStatus(inv.status)
        ? `the ${noun.toLowerCase()} is ${inv.status.toLowerCase()}`
        : inv.currency !== p.currency || toMinor(inv.total.toString(), inv.currency) !== toMinor(p.amount.toString(), p.currency)
          ? `the ${noun.toLowerCase()} total changed to ${money(inv.total.toString(), inv.currency, t.timezone)}`
          : null;

  if (problem || !inv) {
    const note = `Received ${amount} via ${via}, but ${problem}. Check it and refund in ${via} if needed.`;
    await paymentRepository.setNote(tx, p.tenantId, p.id, note.slice(0, 500));
    await AuditService.recordSystem(tx, p.tenantId, { action: "payment.unapplied", resourceType: "Invoice", resourceId: p.invoiceId ?? p.id, changes: { payment: p.id, provider: via, amount: p.amount.toString(), reason: problem } });
    if (inv) {
      await activityRepository.create(tx, p.tenantId, { type: "SYSTEM", entityId: inv.entityId, dealId: inv.dealId, authorId: null, body: `${noun} ${inv.number}: ${note}` });
    }
    const path = inv ? `/w/${t.slug}/invoices?open=${inv.id}` : `/w/${t.slug}/invoices`;
    await notifyAll((await admins(p.tenantId)).map((m) => m.id), `Payment needs attention: ${amount} via ${via}`, note, path, [["Reference", r.captureRef ?? p.providerRef ?? p.id]]);
    return;
  }

  const after = await invoiceRepository.update(tx, p.tenantId, inv.id, { status: "PAID", paidAt: now, ...(inv.sentAt ? {} : { sentAt: now }) }, inv.status);
  // Changed meanwhile: roll back (the claim too) and let the next check retry.
  if (!after) throw new Error("Invoice changed while applying a payment");
  await activityRepository.create(tx, p.tenantId, {
    type: "SYSTEM", entityId: after.entityId, dealId: after.dealId, authorId: null,
    body: `${noun} ${after.number} paid online via ${via} · ${amount}`,
  });
  await AuditService.recordSystem(tx, p.tenantId, {
    action: "update", resourceType: "Invoice", resourceId: after.id,
    changes: { status: { from: inv.status, to: "PAID" }, via, payment: p.id },
  });
  const scope = { tenantId: t.id, slug: t.slug, niche: t.nicheKey as NicheKey, terminology: terms, membershipId: null, timezone: t.timezone };
  await WebhookService.emit(tx, scope, "invoice.paid", {
    ...invoicePayload(after),
    payment: { id: p.id, provider: fromDbProvider(p.provider), reference: r.captureRef ?? p.providerRef, source: "online" },
  });
  const owners = after.entity.ownerId ? [after.entity.ownerId] : (await admins(p.tenantId)).map((m) => m.id);
  await notifyAll(owners, `${after.entity.name} paid ${noun.toLowerCase()} ${after.number}`, `${amount} via ${via}.`, `/w/${t.slug}/invoices?open=${after.id}`, [[terms.entity.singular, after.entity.name], ["Amount", amount]]);
}

/** Apply a payment the provider says is paid. Exactly once (status claim), in one transaction. */
async function fulfil(p: Payment, r: CheckResult, now: Date) {
  const t = await paymentRepository.tenantForPayment(p.tenantId);
  if (!t) return;
  const expected = toMinor(p.amount.toString(), p.currency);
  const amountOk = r.amountMinor === expected && (!r.currency || r.currency.toUpperCase() === p.currency.toUpperCase());
  await withTransaction(async (tx) => {
    const won = await paymentRepository.claimPaid(tx, p.tenantId, p.id, { paidAt: now, captureRef: r.captureRef ?? null, payerEmail: r.payerEmail?.slice(0, 254) ?? null });
    if (!won) return;
    if (!amountOk) {
      const note = `The provider reported ${r.amountMinor ?? "?"} ${r.currency ?? ""} (minor units), expected ${expected} ${p.currency}; not applied.`;
      await paymentRepository.setNote(tx, p.tenantId, p.id, note);
      await AuditService.recordSystem(tx, p.tenantId, { action: "payment.unapplied", resourceType: p.purpose === "PLAN" ? "Tenant" : "Invoice", resourceId: p.invoiceId ?? p.tenantId, changes: { payment: p.id, reason: "amount mismatch" } });
      log.warn("payment.amount_mismatch", { payment: p.id });
      return;
    }
    if (p.purpose === "PLAN") await applyPlan(tx, p, t, now);
    else await applyInvoice(tx, p, t, r, now);
  });
}

/**
 * Online payments (docs/02 §6m). Two flows share one table and one confirmation path:
 *  - PLAN: a workspace owner buys a plan period from the platform (keys in the environment);
 *    paying extends `planUntil` (see `extendPlanUntil`).
 *  - INVOICE: a client pays an invoice from its share link to the workspace's own Stripe/PayPal
 *    (keys in Settings → Payments); paying marks it PAID and emits `invoice.paid`.
 * The provider is the source of truth: the return URL, Stripe webhooks and the cron only trigger
 * `confirm`, which asks the provider and applies the result once.
 */
export const PaymentService = {
  /** Providers the platform takes plan payments with. */
  platformProviders: () => platformProviders(),

  // ── Settings → Payments ───────────────────────────────────────────────────
  async settings(ctx: ServiceContext) {
    if (!can(ctx.role, "settings.payments")) throw new ForbiddenError();
    const row = await paymentRepository.paymentConfig(ctx.tenantId);
    const cfg = readPaymentConfig(row?.paymentConfig);
    return {
      currency: row?.currency ?? "USD",
      paypalSupportsCurrency: providerSupports("paypal", row?.currency ?? "USD"),
      stripe: cfg.stripe ? { keyHint: cfg.stripe.keyHint, live: cfg.stripe.live, webhook: Boolean(cfg.stripe.webhookEnc) } : null,
      paypal: cfg.paypal ? { clientIdHint: keyHint(cfg.paypal.clientId), mode: cfg.paypal.mode } : null,
      stripeWebhookUrl: appLink(`/api/payments/stripe/webhook/${ctx.tenantId}`),
    };
  },

  /** Save (and test) the workspace's Stripe or PayPal keys. A blank secret keeps the saved one. */
  async saveSettings(ctx: ServiceContext, raw: unknown) {
    if (!can(ctx.role, "settings.payments")) throw new ForbiddenError();
    const input = paymentSettingsSchema.parse(raw);
    const cfg: StoredPaymentConfig = readPaymentConfig((await paymentRepository.paymentConfig(ctx.tenantId))?.paymentConfig);
    const decrypt = (enc: string) => {
      try {
        return decryptSecret(enc);
      } catch {
        return null;
      }
    };
    let next: StoredPaymentConfig;
    if (input.provider === "stripe") {
      const key = input.secretKey || (cfg.stripe ? decrypt(cfg.stripe.keyEnc) : null);
      if (!key) throw new ValidationError("Paste your Stripe secret key.");
      if (input.secretKey) {
        try {
          await gateways.make({ provider: "stripe", secretKey: key }).ping();
        } catch (e) {
          throw new ValidationError(e instanceof GatewayError ? e.message : "Couldn't reach Stripe. Try again.");
        }
      }
      next = {
        ...cfg,
        stripe: {
          keyEnc: input.secretKey ? encryptSecret(key) : (cfg.stripe?.keyEnc ?? encryptSecret(key)),
          keyHint: keyHint(key),
          live: key.includes("_live_"),
          webhookEnc: input.webhookSecret ? encryptSecret(input.webhookSecret) : (cfg.stripe?.webhookEnc ?? null),
        },
      };
    } else {
      const same = cfg.paypal && cfg.paypal.clientId === input.clientId && cfg.paypal.mode === input.mode;
      const secret = input.clientSecret || (cfg.paypal && cfg.paypal.clientId === input.clientId ? decrypt(cfg.paypal.secretEnc) : null);
      if (!secret) throw new ValidationError("Paste the PayPal app's Secret.");
      if (!same || input.clientSecret) {
        try {
          await gateways.make({ provider: "paypal", clientId: input.clientId, clientSecret: secret, mode: input.mode }).ping();
        } catch (e) {
          throw new ValidationError(e instanceof GatewayError ? e.message : "Couldn't reach PayPal. Try again.");
        }
      }
      next = { ...cfg, paypal: { clientId: input.clientId, secretEnc: encryptSecret(secret), mode: input.mode } };
    }
    await withTransaction(async (tx) => {
      await paymentRepository.setPaymentConfig(tx, ctx.tenantId, toJson(next) as never);
      await AuditService.record(tx, ctx, {
        action: "update", resourceType: "PaymentSettings", resourceId: ctx.tenantId,
        changes: { provider: input.provider, connected: true, ...(input.provider === "paypal" ? { mode: input.mode } : { live: next.stripe?.live, webhook: Boolean(next.stripe?.webhookEnc) }) },
      });
    });
    return PaymentService.settings(ctx);
  },

  async removeSettings(ctx: ServiceContext, provider: unknown) {
    if (!can(ctx.role, "settings.payments")) throw new ForbiddenError();
    if (!isPaymentProvider(provider)) throw new ValidationError("Unknown provider.");
    const cfg = readPaymentConfig((await paymentRepository.paymentConfig(ctx.tenantId))?.paymentConfig);
    const next: StoredPaymentConfig = { ...cfg };
    delete next[provider];
    await withTransaction(async (tx) => {
      await paymentRepository.setPaymentConfig(tx, ctx.tenantId, next.stripe || next.paypal ? (toJson(next) as never) : null);
      await AuditService.record(tx, ctx, { action: "update", resourceType: "PaymentSettings", resourceId: ctx.tenantId, changes: { provider, connected: false } });
    });
    return PaymentService.settings(ctx);
  },

  // ── Plan payments (workspace → platform) ──────────────────────────────────
  async startPlanCheckout(ctx: ServiceContext, raw: unknown) {
    if (!can(ctx.role, "workspace.billing")) throw new ForbiddenError("Only workspace owners can pay for a plan.");
    const input = planCheckoutSchema.parse(raw);
    const creds = platformCreds(input.provider);
    if (!creds) throw new ValidationError(`Paying with ${PROVIDER_NAME[input.provider]} isn't available.`);
    const t = await paymentRepository.tenantForPayment(ctx.tenantId);
    if (!t) throw new NotFoundError("Workspace");
    if (t.plan !== "free" && !t.planTrial && t.planUntil === null) throw new ValidationError("Your plan has no end date, so there's nothing to pay. Contact support to change it.");
    const amount = planPeriodPrice(input.plan, input.months);
    const p = await paymentRepository.create(ctx.tenantId, {
      purpose: "PLAN", provider: toDbProvider(input.provider), amount: amount.toFixed(2), currency: PRICE_CURRENCY,
      plan: input.plan, months: input.months, membershipId: ctx.membershipId,
    });
    const period = input.months === 1 ? "1 month" : `${input.months} months`;
    return begin(ctx.tenantId, p, creds, { description: `${siteConfig().name} ${PLANS[input.plan].name} · ${period} · ${t.name}`, brandName: siteConfig().name });
  },

  /** Settings → Plan & usage: recent plan payments. */
  async planHistory(ctx: ServiceContext) {
    if (!can(ctx.role, "settings.general")) throw new ForbiddenError();
    const rows = await paymentRepository.list(ctx.tenantId, { purpose: "PLAN", limit: 12 });
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      paidAt: r.paidAt?.toISOString() ?? null,
      plan: r.plan,
      months: r.months,
      amount: r.amount.toString(),
      currency: r.currency,
      provider: fromDbProvider(r.provider),
      status: r.status,
      note: r.note,
    }));
  },

  // ── Invoice payments (client → workspace) ─────────────────────────────────
  /** From the public share page. The token is the credential; the money goes to the workspace's own account. */
  async startInvoiceCheckout(token: string, provider: unknown, ip: string) {
    if (!SHARE_TOKEN_RE.test(token)) throw new NotFoundError("Invoice");
    if (!isPaymentProvider(provider)) throw new ValidationError("Choose how to pay.");
    if (!(await RateLimiter.hit(`invoice-pay:${ip}`, 20, HOUR)).ok) throw new ValidationError("Too many attempts. Try again in an hour.");
    const inv = await invoiceRepository.findByShareHash(sha256Hex(token));
    if (!inv || inv.kind !== "INVOICE") throw new NotFoundError("Invoice");
    const noun = (inv.tenant.terminology as unknown as Terminology).invoice.singular;
    if (inv.status === "PAID") throw new ValidationError(`This ${noun.toLowerCase()} is already paid.`);
    if (!isPayableStatus(inv.status)) throw new ValidationError(`This ${noun.toLowerCase()} can't be paid online.`);
    if (Number(inv.total) <= 0) throw new ValidationError(`This ${noun.toLowerCase()} has nothing to pay.`);
    if (!providerSupports(provider, inv.currency)) throw new ValidationError(`${PROVIDER_NAME[provider]} doesn't accept ${inv.currency}. Choose another way to pay.`);
    const creds = tenantCreds(inv.tenant.paymentConfig, provider);
    if (!creds) throw new ValidationError(`${PROVIDER_NAME[provider]} isn't available for this ${noun.toLowerCase()}.`);
    const p = await paymentRepository.create(inv.tenantId, {
      purpose: "INVOICE", provider: toDbProvider(provider), amount: inv.total.toString(), currency: inv.currency, invoiceId: inv.id,
    });
    return begin(inv.tenantId, p, creds, { description: `${inv.tenant.name} · ${noun} ${inv.number}`, brandName: inv.tenant.name, customerEmail: inv.entity.email });
  },

  // ── Confirmation (return URL, webhooks, cron) ─────────────────────────────
  /** Ask the provider about a payment and apply it if paid. Safe to call any number of times. */
  async confirm(id: string, now = new Date()): Promise<Payment | null> {
    const p = await paymentRepository.findById(id);
    if (!p || p.status === "PAID" || !p.providerRef) return p;
    const t = p.purpose === "INVOICE" ? await paymentRepository.tenantForPayment(p.tenantId) : null;
    const creds = credsFor(p, t?.paymentConfig);
    if (!creds) return p;
    let r: CheckResult;
    try {
      r = await gateways.make(creds).check(p.providerRef);
    } catch (e) {
      log.warn("payment.check_failed", { payment: p.id, error: serializeError(e) });
      return p;
    }
    if (r.state === "paid") await fulfil(p, r, now);
    else if (r.state === "failed" && p.status === "PENDING") await paymentRepository.close(p.tenantId, p.id, "FAILED", r.reason?.slice(0, 300) ?? null);
    return paymentRepository.findById(id);
  },

  /** Where the provider's return/cancel URL should land the payer. */
  async returnPath(id: string, cancelled: boolean): Promise<string> {
    if (!/^[a-z0-9]{20,40}$/.test(id)) return "/";
    let p = await PaymentService.confirm(id);
    if (!p) return "/";
    if (cancelled && p.status === "PENDING" && (await paymentRepository.close(p.tenantId, p.id, "EXPIRED", "Cancelled at checkout."))) p = { ...p, status: "EXPIRED" };
    const result: PaymentResult = p.status === "PAID" ? "paid" : cancelled ? "cancelled" : p.status === "PENDING" ? "pending" : "failed";
    const t = await paymentRepository.tenantForPayment(p.tenantId);
    if (!t) return "/";
    if (p.purpose === "PLAN") return `/w/${t.slug}/settings/plan?payment=${result}`;
    const inv = p.invoiceId ? await invoiceRepository.findById(p.tenantId, p.invoiceId) : null;
    if (!inv?.shareTokenEnc) return "/";
    try {
      return `/share/invoices/${decryptSecret(inv.shareTokenEnc)}?payment=${result}`;
    } catch {
      return "/";
    }
  },

  /**
   * Signed Stripe webhook. `tenantId` = a workspace's own endpoint (invoice payments, its signing
   * secret); null = the platform's endpoint (plan payments, `STRIPE_WEBHOOK_SECRET`).
   */
  async stripeWebhook(rawBody: string, signature: string | null, tenantId: string | null): Promise<{ ok: boolean }> {
    let secret: string | null;
    if (tenantId) {
      if (!/^[a-z0-9]{20,40}$/.test(tenantId)) return { ok: false };
      secret = tenantStripeWebhookSecret((await paymentRepository.paymentConfig(tenantId))?.paymentConfig);
    } else secret = process.env.STRIPE_WEBHOOK_SECRET?.trim() || null;
    if (!secret || !verifyStripeSignature(rawBody, signature, secret)) return { ok: false };
    let event: { type?: unknown; data?: { object?: { id?: unknown; object?: unknown } } };
    try {
      event = JSON.parse(rawBody) as typeof event;
    } catch {
      return { ok: false };
    }
    const obj = event.data?.object;
    if (typeof event.type === "string" && event.type.startsWith("checkout.session.") && obj?.object === "checkout.session" && typeof obj.id === "string") {
      const p = await paymentRepository.findByRef("STRIPE", obj.id);
      const mine = p && (tenantId ? p.tenantId === tenantId && p.purpose === "INVOICE" : p.purpose === "PLAN");
      if (p && mine) await PaymentService.confirm(p.id);
    }
    return { ok: true };
  },

  /** Cron: re-check recent pending checkouts (closed tabs, missed webhooks), expire old ones. */
  async reconcile(now = new Date(), limit = 25) {
    const due = await paymentRepository.pending(new Date(now.getTime() - PENDING_WINDOW_MS), new Date(now.getTime() - 2 * 60_000), limit);
    let paid = 0;
    for (const { id } of due) {
      try {
        if ((await PaymentService.confirm(id, now))?.status === "PAID") paid++;
      } catch (e) {
        log.error("payment.reconcile_failed", { payment: id, error: serializeError(e) });
      }
    }
    const expired = await paymentRepository.expireOlderThan(new Date(now.getTime() - PENDING_WINDOW_MS));
    return { checked: due.length, paid, expired };
  },
};

