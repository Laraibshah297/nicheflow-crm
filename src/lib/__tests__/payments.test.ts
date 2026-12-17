import { describe, expect, it } from "vitest";
import {
  addMonthsUtc, currencyDecimals, extendPlanUntil, keyHint, minorToString, planPeriodPrice, providerSupports, toMinor,
} from "@/lib/payments";
import { paymentSettingsSchema, planCheckoutSchema } from "@/lib/validation/payments";
import { paypalGateway, platformCreds, platformProviders, stripeGateway, GatewayError } from "@/server/payments/gateways";
import { signStripePayload, verifyStripeSignature } from "@/server/payments/stripe-signature";

describe("money in minor units", () => {
  it("uses each currency's precision", () => {
    expect(currencyDecimals("usd")).toBe(2);
    expect(currencyDecimals("JPY")).toBe(0);
    expect(currencyDecimals("KWD")).toBe(3);
    expect(toMinor("12.34", "USD")).toBe(1234);
    expect(toMinor(0.1 + 0.2, "EUR")).toBe(30);
    expect(toMinor("1500", "JPY")).toBe(1500);
    expect(toMinor("1.235", "KWD")).toBe(1235);
    expect(toMinor("999999999999.99", "USD")).toBe(99999999999999);
    expect(minorToString(1234, "USD")).toBe("12.34");
    expect(minorToString(1500, "JPY")).toBe("1500");
    expect(minorToString(5, "USD")).toBe("0.05");
  });

  it("knows which currencies PayPal takes", () => {
    expect(providerSupports("paypal", "usd")).toBe(true);
    expect(providerSupports("paypal", "PKR")).toBe(false);
    expect(providerSupports("stripe", "PKR")).toBe(true);
  });
});

describe("plan periods", () => {
  it("charges a year as ten months", () => {
    expect(planPeriodPrice("pro", 1)).toBe(29);
    expect(planPeriodPrice("pro", 12)).toBe(290);
    expect(planPeriodPrice("business", 12)).toBe(790);
  });

  it("adds calendar months in UTC and clamps to the month's end", () => {
    expect(addMonthsUtc(new Date("2026-01-31T10:00:00Z"), 1).toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(addMonthsUtc(new Date("2028-01-31T00:00:00Z"), 1).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(addMonthsUtc(new Date("2026-12-17T00:00:00Z"), 12).toISOString()).toBe("2027-12-17T00:00:00.000Z");
  });

  it("extends a paid period of the same plan, otherwise starts today", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    const later = new Date("2027-01-10T00:00:00Z");
    expect(extendPlanUntil({ plan: "pro", planUntil: later, planTrial: false }, "pro", 1, now).toISOString()).toBe("2027-02-10T00:00:00.000Z");
    // A trial, another plan, or a lapsed period: from today.
    expect(extendPlanUntil({ plan: "pro", planUntil: later, planTrial: true }, "pro", 1, now).toISOString()).toBe("2027-01-17T00:00:00.000Z");
    expect(extendPlanUntil({ plan: "pro", planUntil: later, planTrial: false }, "business", 1, now).toISOString()).toBe("2027-01-17T00:00:00.000Z");
    expect(extendPlanUntil({ plan: "pro", planUntil: new Date("2026-12-01T00:00:00Z"), planTrial: false }, "pro", 12, now).toISOString()).toBe("2027-12-17T00:00:00.000Z");
    expect(extendPlanUntil({ plan: "free", planUntil: null, planTrial: false }, "pro", 1, now).toISOString()).toBe("2027-01-17T00:00:00.000Z");
  });
});

describe("Stripe signatures", () => {
  const secret = "whsec_test_secret_123456";
  const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
  const now = Date.UTC(2026, 11, 17, 12);

  it("accepts a fresh, matching signature (any of several v1 values)", () => {
    const header = signStripePayload(body, secret, now);
    expect(verifyStripeSignature(body, header, secret, now)).toBe(true);
    expect(verifyStripeSignature(body, `${header},v1=deadbeef`, secret, now)).toBe(true);
    expect(verifyStripeSignature(body, header.replace("v1=", "v1=00,v1="), secret, now)).toBe(true);
  });

  it("rejects tampering, the wrong secret, old timestamps and junk", () => {
    const header = signStripePayload(body, secret, now);
    expect(verifyStripeSignature(`${body} `, header, secret, now)).toBe(false);
    expect(verifyStripeSignature(body, header, "whsec_other_secret_1", now)).toBe(false);
    expect(verifyStripeSignature(body, header, secret, now + 10 * 60_000)).toBe(false);
    expect(verifyStripeSignature(body, null, secret, now)).toBe(false);
    expect(verifyStripeSignature(body, "t=abc,v1=", secret, now)).toBe(false);
    expect(verifyStripeSignature(body, header, "", now)).toBe(false);
  });
});

describe("validation and hints", () => {
  it("checks key shapes and lets a blank secret mean keep", () => {
    expect(paymentSettingsSchema.safeParse({ provider: "stripe", secretKey: "sk_live_abcdefghijklmnop" }).success).toBe(true);
    expect(paymentSettingsSchema.safeParse({ provider: "stripe", secretKey: "pk_live_abcdefghijklmnop" }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ provider: "stripe", secretKey: "", webhookSecret: "whsec_abcdefghijkl" }).success).toBe(true);
    expect(paymentSettingsSchema.safeParse({ provider: "stripe", webhookSecret: "nope" }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ provider: "paypal", clientId: "AbCdEfGhIjKlMn", clientSecret: "", mode: "sandbox" }).success).toBe(true);
    expect(paymentSettingsSchema.safeParse({ provider: "paypal", clientId: "short" }).success).toBe(false);
    expect(planCheckoutSchema.safeParse({ plan: "pro", months: 12, provider: "paypal" }).success).toBe(true);
    expect(planCheckoutSchema.safeParse({ plan: "free", months: 1, provider: "stripe" }).success).toBe(false);
    expect(planCheckoutSchema.safeParse({ plan: "pro", months: 6, provider: "stripe" }).success).toBe(false);
    expect(keyHint("sk_live_51ABCDEFGHxyz9")).toBe("sk_live_…xyz9");
    expect(keyHint("AbCdEfGhIjKlMn1234")).toBe("…1234");
  });

  it("reads the platform's accounts from the environment", () => {
    expect(platformProviders({})).toEqual([]);
    expect(platformProviders({ STRIPE_SECRET_KEY: "sk_test_x", PAYPAL_CLIENT_ID: "id" })).toEqual(["stripe"]);
    expect(platformCreds("paypal", { PAYPAL_CLIENT_ID: "id", PAYPAL_CLIENT_SECRET: "s" })).toEqual({ provider: "paypal", clientId: "id", clientSecret: "s", mode: "sandbox" });
    expect(platformCreds("paypal", { PAYPAL_CLIENT_ID: "id", PAYPAL_CLIENT_SECRET: "s", PAYPAL_MODE: "live" })).toMatchObject({ mode: "live" });
  });
});

type Call = { url: string; init: RequestInit };
function fakeFetch(handler: (url: string, init: RequestInit) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const r = handler(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

const checkoutInput = { reference: "cpay1", amountMinor: 1234, currency: "USD", description: "Acme · Invoice INV-1", brandName: "Acme", returnUrl: "https://app.test/r", cancelUrl: "https://app.test/r?cancel=1", customerEmail: "c@x.test" };

describe("Stripe gateway", () => {
  it("creates a Checkout Session with the amount, reference and idempotency key", async () => {
    const { f, calls } = fakeFetch(() => ({ body: { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" } }));
    const out = await stripeGateway("sk_test_key", f).checkout(checkoutInput);
    expect(out).toEqual({ ref: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    const { url, init } = calls[0] as Call;
    expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk_test_key");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("checkout-cpay1");
    const form = new URLSearchParams(String(init.body));
    expect(form.get("mode")).toBe("payment");
    expect(form.get("line_items[0][price_data][unit_amount]")).toBe("1234");
    expect(form.get("line_items[0][price_data][currency]")).toBe("usd");
    expect(form.get("client_reference_id")).toBe("cpay1");
    expect(form.get("metadata[payment]")).toBe("cpay1");
    expect(form.get("customer_email")).toBe("c@x.test");
  });

  it("maps session states and errors", async () => {
    let session: Record<string, unknown> = {};
    const { f } = fakeFetch(() => ({ body: session }));
    const g = stripeGateway("sk_test_key", f);
    session = { payment_status: "paid", status: "complete", amount_total: 1234, currency: "usd", payment_intent: "pi_1", customer_details: { email: "p@x.test" } };
    expect(await g.check("cs_1")).toEqual({ state: "paid", amountMinor: 1234, currency: "USD", captureRef: "pi_1", payerEmail: "p@x.test" });
    session = { payment_status: "unpaid", status: "open", amount_total: 1234, currency: "usd", payment_intent: null };
    expect((await g.check("cs_1")).state).toBe("pending");
    session = { payment_status: "unpaid", status: "expired" };
    expect((await g.check("cs_1")).state).toBe("failed");

    const bad = fakeFetch(() => ({ status: 401, body: { error: { message: "Invalid API Key provided" } } }));
    await expect(stripeGateway("sk_test_bad", bad.f).ping()).rejects.toThrow("Stripe rejected the API key.");
    const unsupported = fakeFetch(() => ({ status: 400, body: { error: { message: "Invalid currency: xyz" } } }));
    await expect(stripeGateway("sk_test_key", unsupported.f).checkout(checkoutInput)).rejects.toBeInstanceOf(GatewayError);
  });
});

describe("PayPal gateway", () => {
  it("gets a token once, creates an order and returns the approval link", async () => {
    const { f, calls } = fakeFetch((url) =>
      url.endsWith("/v1/oauth2/token")
        ? { body: { access_token: "A21", expires_in: 3600 } }
        : { status: 201, body: { id: "ORDER1", status: "PAYER_ACTION_REQUIRED", links: [{ rel: "self", href: "x" }, { rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=ORDER1" }] } },
    );
    const g = paypalGateway({ clientId: "cid-unique-1", clientSecret: "sec", mode: "sandbox" }, f);
    expect(await g.checkout(checkoutInput)).toEqual({ ref: "ORDER1", url: "https://www.sandbox.paypal.com/checkoutnow?token=ORDER1" });
    await g.checkout({ ...checkoutInput, reference: "cpay2" });
    expect(calls.filter((c) => c.url.endsWith("/v1/oauth2/token"))).toHaveLength(1);
    const order = calls.find((c) => c.url.endsWith("/v2/checkout/orders")) as Call;
    expect(order.url.startsWith("https://api-m.sandbox.paypal.com")).toBe(true);
    expect((order.init.headers as Record<string, string>)["PayPal-Request-Id"]).toBe("checkout-cpay1");
    const body = JSON.parse(String(order.init.body)) as { purchase_units: Array<{ amount: { value: string; currency_code: string }; custom_id: string }> };
    expect(body.purchase_units[0]).toMatchObject({ custom_id: "cpay1", amount: { value: "12.34", currency_code: "USD" } });
  });

  it("captures an approved order and reports it paid; handles an already captured one", async () => {
    const completed = { id: "O2", status: "COMPLETED", payer: { email_address: "buyer@x.test" }, purchase_units: [{ payments: { captures: [{ id: "CAP1", status: "COMPLETED", amount: { currency_code: "USD", value: "12.34" } }] } }] };
    let captureReply: { status?: number; body: unknown } = { status: 201, body: completed };
    let order: unknown = { id: "O2", status: "APPROVED", purchase_units: [{ amount: { currency_code: "USD", value: "12.34" } }] };
    const { f, calls } = fakeFetch((url, init) => {
      if (url.endsWith("/v1/oauth2/token")) return { body: { access_token: "T", expires_in: 3600 } };
      if (url.endsWith("/capture")) return captureReply;
      void init;
      return { body: order };
    });
    const g = paypalGateway({ clientId: "cid-unique-2", clientSecret: "sec", mode: "live" }, f);
    expect(await g.check("O2")).toEqual({ state: "paid", amountMinor: 1234, currency: "USD", captureRef: "CAP1", payerEmail: "buyer@x.test" });
    expect(calls.some((c) => c.url === "https://api-m.paypal.com/v2/checkout/orders/O2/capture")).toBe(true);

    captureReply = { status: 422, body: { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }] } };
    let gets = 0;
    const second = fakeFetch((url) => {
      if (url.endsWith("/v1/oauth2/token")) return { body: { access_token: "T", expires_in: 3600 } };
      if (url.endsWith("/capture")) return captureReply;
      gets++;
      return { body: gets === 1 ? order : completed };
    });
    expect((await paypalGateway({ clientId: "cid-unique-3", clientSecret: "sec", mode: "live" }, second.f).check("O2")).state).toBe("paid");

    order = { id: "O3", status: "PAYER_ACTION_REQUIRED" };
    expect((await g.check("O3")).state).toBe("pending");
    order = { id: "O4", status: "VOIDED" };
    expect((await g.check("O4")).state).toBe("failed");
  });

  it("explains bad credentials", async () => {
    const { f } = fakeFetch(() => ({ status: 401, body: { error: "invalid_client" } }));
    await expect(paypalGateway({ clientId: "cid-unique-4", clientSecret: "bad", mode: "live" }, f).ping()).rejects.toThrow(/PayPal rejected/);
  });
});
