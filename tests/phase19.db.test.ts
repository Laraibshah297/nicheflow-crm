/** Online payments: workspace keys, invoice and plan checkouts, confirmation, webhooks, reconcile. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { gateways, type CheckoutInput, type CheckResult, type Gateway, type GatewayCreds } from "@/server/payments/gateways";
import { signStripePayload } from "@/server/payments/stripe-signature";
import { InvoiceService } from "@/server/services/invoice.service";
import { PaymentService } from "@/server/services/payment.service";
import { __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p19${Date.now().toString(36)}`;

/** Stand-in for Stripe/PayPal: remembers checkouts; tests decide what `check` reports. */
const fake = {
  n: 0,
  checkouts: [] as Array<{ creds: GatewayCreds; input: CheckoutInput; ref: string }>,
  results: new Map<string, CheckResult>(),
  pings: [] as GatewayCreds[],
  pingFails: false,
};
const realMake = gateways.make;

run("Phase 19 online payments (db)", () => {
  let owner: ServiceContext;
  let admin: ServiceContext;
  let tenantId: string;
  const env = { ...process.env };
  const ip = (s: string) => `10.19.0.${s}`;

  const paidFor = (ref: string, amountMinor: number, currency = "USD"): CheckResult => ({ state: "paid", amountMinor, currency, captureRef: `cap_${ref}`, payerEmail: "payer@x.test" });
  const lastCheckout = () => fake.checkouts[fake.checkouts.length - 1] as (typeof fake.checkouts)[number];
  const newInvoice = async (unitPrice = 150, send = true) => {
    const entity = await prisma.entity.findFirstOrThrow({ where: { tenantId, deletedAt: null }, orderBy: { createdAt: "asc" } });
    const inv = await InvoiceService.create(owner, { kind: "INVOICE", entityId: entity.id, issuedAt: "2026-12-01", dueAt: "2099-01-01", taxRate: 0, lineItems: [{ description: "Cleaning", quantity: 1, unitPrice }] });
    if (send) await InvoiceService.setStatus(owner, { id: inv.id, status: "SENT" });
    const token = (await InvoiceService.shareLink(owner, inv.id)).url.split("/share/invoices/")[1] as string;
    return { inv, token };
  };

  beforeAll(async () => {
    __setRateLimitStore(null);
    process.env.STRIPE_SECRET_KEY = "sk_test_platformkey123";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_platform_secret_1";
    gateways.make = (creds: GatewayCreds): Gateway => ({
      provider: creds.provider,
      async checkout(input) {
        const ref = `${creds.provider === "stripe" ? "cs" : "PP"}_${suffix}_${++fake.n}`;
        fake.checkouts.push({ creds, input, ref });
        return { ref, url: `https://pay.test/${ref}` };
      },
      async check(ref) {
        return fake.results.get(ref) ?? { state: "pending" };
      },
      async ping() {
        fake.pings.push(creds);
        if (fake.pingFails) throw new (await import("@/server/payments/gateways")).GatewayError("Stripe rejected the API key.");
      },
    });
    const o = await prisma.user.create({ data: { email: `o@${suffix}.test`, name: "Olivia Owner", emailVerified: new Date() } });
    const { tenant, membership } = await TenantService.createWorkspace(o.id, { name: `Pay ${suffix}`, nicheKey: "dental", demoData: true });
    tenantId = tenant.id;
    await prisma.tenant.update({ where: { id: tenantId }, data: { currency: "USD" } });
    owner = { tenantId, slug: tenant.slug, niche: "dental", terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER", timezone: "UTC" };
    const a = await prisma.user.create({ data: { email: `a@${suffix}.test`, name: "Adam Admin" } });
    const am = await prisma.membership.create({ data: { tenantId, userId: a.id, role: "ADMIN" } });
    admin = { ...owner, membershipId: am.id, role: "ADMIN" };
  });

  afterAll(async () => {
    gateways.make = realMake;
    process.env = env;
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("saves the workspace's keys encrypted, tests them, and never returns them", async () => {
    fake.pingFails = true;
    await expect(PaymentService.saveSettings(admin, { provider: "stripe", secretKey: "sk_live_wrongkey123456" })).rejects.toThrow("Stripe rejected the API key.");
    fake.pingFails = false;
    const s = await PaymentService.saveSettings(admin, { provider: "stripe", secretKey: "sk_live_tenantkey123456", webhookSecret: "whsec_tenant_secret_1" });
    expect(s.stripe).toEqual({ keyHint: "sk_live_…3456", live: true, webhook: true });
    expect(s.stripeWebhookUrl).toContain(`/api/payments/stripe/webhook/${tenantId}`);
    await PaymentService.saveSettings(admin, { provider: "paypal", clientId: "PAYPAL-CLIENT-ID-123", clientSecret: "paypal-secret-xyz", mode: "sandbox" });
    // Keeping the secret: same client id, blank secret, no new ping needed.
    const pings = fake.pings.length;
    await PaymentService.saveSettings(admin, { provider: "paypal", clientId: "PAYPAL-CLIENT-ID-123", clientSecret: "", mode: "sandbox" });
    expect(fake.pings.length).toBe(pings);

    const raw = JSON.stringify((await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).paymentConfig);
    expect(raw).not.toContain("sk_live_tenantkey123456");
    expect(raw).not.toContain("paypal-secret-xyz");
    expect(raw).not.toContain("whsec_tenant_secret_1");
    // Staff and managers can't touch it.
    await expect(PaymentService.settings({ ...owner, role: "MANAGER" })).rejects.toThrow();
    expect(await prisma.auditLog.count({ where: { tenantId, resourceType: "PaymentSettings" } })).toBe(3);
  });

  it("a client pays an invoice by card: paid once, timeline, webhook event, owner notified", async () => {
    const { inv, token } = await newInvoice(150);
    const view = await InvoiceService.publicView(token);
    expect(view?.payWith).toEqual(["stripe", "paypal"]);

    const { url } = await PaymentService.startInvoiceCheckout(token, "stripe", ip("1"));
    const co = lastCheckout();
    expect(url).toBe(`https://pay.test/${co.ref}`);
    expect(co.creds).toEqual({ provider: "stripe", secretKey: "sk_live_tenantkey123456" });
    expect(co.input).toMatchObject({ amountMinor: 15000, currency: "USD", brandName: `Pay ${suffix}` });
    expect(co.input.description).toContain(inv.number);
    expect(co.input.returnUrl).toMatch(/\/api\/payments\/return\/c[a-z0-9]+$/);

    const paymentId = co.input.reference;
    // Not paid yet: stays pending; the return page says so.
    expect(await PaymentService.returnPath(paymentId, false)).toBe(`/share/invoices/${token}?payment=pending`);

    fake.results.set(co.ref, paidFor(co.ref, 15000));
    expect(await PaymentService.returnPath(paymentId, false)).toBe(`/share/invoices/${token}?payment=paid`);
    await PaymentService.confirm(paymentId); // again: no second effect

    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(after.status).toBe("PAID");
    expect(after.paidAt).not.toBeNull();
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    expect(p).toMatchObject({ status: "PAID", captureRef: `cap_${co.ref}`, payerEmail: "payer@x.test", note: null });
    expect(await prisma.activity.count({ where: { tenantId, body: { contains: `${inv.number} paid online via Stripe` } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { tenantId, resourceId: inv.id, action: "update", actorId: null } })).toBe(1);
    expect(await prisma.notification.count({ where: { tenantId, type: "invoice.paid" } })).toBeGreaterThanOrEqual(1);
    expect((await InvoiceService.publicView(token))?.payWith).toEqual([]);
    await expect(PaymentService.startInvoiceCheckout(token, "stripe", ip("1"))).rejects.toThrow(/already paid/);
  });

  it("doesn't mark an invoice paid when its total changed after checkout; flags it instead", async () => {
    // A draft shared by link can be paid, and edited while the client is at checkout.
    const { inv, token } = await newInvoice(80, false);
    await PaymentService.startInvoiceCheckout(token, "paypal", ip("2"));
    const co = lastCheckout();
    expect(co.creds).toMatchObject({ provider: "paypal", clientId: "PAYPAL-CLIENT-ID-123", clientSecret: "paypal-secret-xyz", mode: "sandbox" });
    await InvoiceService.update(owner, inv.id, { kind: "INVOICE", entityId: inv.entity.id, issuedAt: "2026-12-01", dueAt: "2099-01-01", taxRate: 0, lineItems: [{ description: "Cleaning", quantity: 2, unitPrice: 80 }] });
    fake.results.set(co.ref, paidFor(co.ref, 8000));
    await PaymentService.confirm(co.input.reference);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("DRAFT");
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: co.input.reference } });
    expect(p.status).toBe("PAID");
    expect(p.note).toMatch(/total changed/);
    expect(await prisma.notification.count({ where: { tenantId, title: { startsWith: "Payment needs attention" } } })).toBeGreaterThanOrEqual(1);
  });

  it("ignores a provider report whose amount differs from what was asked", async () => {
    const { inv, token } = await newInvoice(40);
    await PaymentService.startInvoiceCheckout(token, "stripe", ip("3"));
    const co = lastCheckout();
    fake.results.set(co.ref, paidFor(co.ref, 100));
    await PaymentService.confirm(co.input.reference);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("SENT");
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: co.input.reference } })).note).toMatch(/not applied/);
  });

  it("cancel at checkout: expires the payment and lands on the share page", async () => {
    const { token } = await newInvoice(20);
    await PaymentService.startInvoiceCheckout(token, "stripe", ip("4"));
    const co = lastCheckout();
    expect(await PaymentService.returnPath(co.input.reference, true)).toBe(`/share/invoices/${token}?payment=cancelled`);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: co.input.reference } })).status).toBe("EXPIRED");
    expect(await PaymentService.returnPath("not-an-id", false)).toBe("/");
  });

  it("a signed Stripe webhook on the workspace's endpoint confirms its payment; bad or foreign ones don't", async () => {
    const { inv, token } = await newInvoice(55);
    await PaymentService.startInvoiceCheckout(token, "stripe", ip("5"));
    const co = lastCheckout();
    fake.results.set(co.ref, paidFor(co.ref, 5500));
    const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: { id: co.ref, object: "checkout.session" } } });
    expect(await PaymentService.stripeWebhook(body, "t=1,v1=bad", tenantId)).toEqual({ ok: false });
    // Signed with the platform secret, sent to the workspace's endpoint: rejected.
    expect(await PaymentService.stripeWebhook(body, signStripePayload(body, "whsec_platform_secret_1"), tenantId)).toEqual({ ok: false });
    // The platform endpoint won't apply an invoice payment.
    expect(await PaymentService.stripeWebhook(body, signStripePayload(body, "whsec_platform_secret_1"), null)).toEqual({ ok: true });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("SENT");
    expect(await PaymentService.stripeWebhook(body, signStripePayload(body, "whsec_tenant_secret_1"), tenantId)).toEqual({ ok: true });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("PAID");
  });

  it("only owners pay for a plan; paying ends the trial and repeat payments extend the period", async () => {
    await expect(PaymentService.startPlanCheckout(admin, { plan: "pro", months: 1, provider: "stripe" })).rejects.toThrow(/owners/);
    await expect(PaymentService.startPlanCheckout(owner, { plan: "pro", months: 1, provider: "paypal" })).rejects.toThrow(/isn't available/);

    await PaymentService.startPlanCheckout(owner, { plan: "pro", months: 1, provider: "stripe" });
    const first = lastCheckout();
    expect(first.creds).toEqual({ provider: "stripe", secretKey: "sk_test_platformkey123" });
    expect(first.input.amountMinor).toBe(2900);
    fake.results.set(first.ref, paidFor(first.ref, 2900));
    const now = new Date();
    await PaymentService.confirm(first.input.reference, now);
    let t = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect(t).toMatchObject({ plan: "pro", planTrial: false });
    const firstEnd = t.planUntil as Date;
    expect(Math.round((firstEnd.getTime() - now.getTime()) / 86_400_000)).toBeGreaterThanOrEqual(28);
    expect(t.planNote).toContain(first.ref);

    await PaymentService.startPlanCheckout(owner, { plan: "pro", months: 12, provider: "stripe" });
    const second = lastCheckout();
    expect(second.input.amountMinor).toBe(29000);
    // Confirmed by the platform's signed webhook this time.
    fake.results.set(second.ref, paidFor(second.ref, 29000));
    const body = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: second.ref, object: "checkout.session" } } });
    expect(await PaymentService.stripeWebhook(body, signStripePayload(body, "whsec_platform_secret_1"), null)).toEqual({ ok: true });
    t = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect((t.planUntil as Date).toISOString().slice(5, 10)).toBe(firstEnd.toISOString().slice(5, 10));
    expect((t.planUntil as Date).getUTCFullYear()).toBe(firstEnd.getUTCFullYear() + 1);

    expect(await prisma.auditLog.count({ where: { tenantId, action: "plan_change" } })).toBe(2);
    expect(await prisma.emailMessage.count({ where: { tenantId, kind: "plan.paid" } })).toBe(2);
    const history = await PaymentService.planHistory(owner);
    expect(history.map((h) => h.status)).toEqual(["PAID", "PAID"]);
  });

  it("the cron re-checks pending checkouts and expires abandoned ones", async () => {
    const { inv, token } = await newInvoice(30);
    await PaymentService.startInvoiceCheckout(token, "stripe", ip("6"));
    const co = lastCheckout();
    await prisma.payment.update({ where: { id: co.input.reference }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
    fake.results.set(co.ref, paidFor(co.ref, 3000));
    const old = await prisma.payment.create({ data: { tenantId, purpose: "INVOICE", provider: "STRIPE", providerRef: `cs_old_${suffix}`, amount: "1.00", currency: "USD", invoiceId: inv.id, createdAt: new Date(Date.now() - 72 * 3_600_000) } });
    const r = await PaymentService.reconcile();
    expect(r.paid).toBeGreaterThanOrEqual(1);
    expect(r.expired).toBeGreaterThanOrEqual(1);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("PAID");
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("EXPIRED");
  });

  it("disconnecting removes the buttons", async () => {
    await PaymentService.removeSettings(admin, "stripe");
    await PaymentService.removeSettings(admin, "paypal");
    expect((await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).paymentConfig).toBeNull();
    const { token } = await newInvoice(10);
    expect((await InvoiceService.publicView(token))?.payWith).toEqual([]);
    await expect(PaymentService.startInvoiceCheckout(token, "stripe", ip("7"))).rejects.toThrow(/isn't available/);
  });
});
