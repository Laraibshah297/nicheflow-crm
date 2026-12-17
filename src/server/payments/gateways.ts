import { minorToString, toMinor, type PaymentProviderKey } from "@/lib/payments";

/**
 * Payment gateways (docs/02 §6m): Stripe Checkout Sessions and PayPal Orders v2, called over their
 * REST APIs with `fetch` (no SDKs). Both are hosted pages: card data never touches this app.
 *
 * `checkout` creates the hosted page; `check` asks the provider whether it was paid (PayPal orders
 * are captured here once approved). The provider is always the source of truth: webhooks and the
 * return URL only tell us *when* to ask.
 */

export type GatewayCreds =
  | { provider: "stripe"; secretKey: string }
  | { provider: "paypal"; clientId: string; clientSecret: string; mode: "live" | "sandbox" };

export type CheckoutInput = {
  /** Our Payment id; used as idempotency key and reference on the provider's side. */
  reference: string;
  amountMinor: number;
  currency: string;
  /** One line shown on the payment page, e.g. "Acme Dental · Invoice INV-0004". */
  description: string;
  brandName: string;
  returnUrl: string;
  cancelUrl: string;
  customerEmail?: string | null;
};

export type CheckoutResult = { ref: string; url: string };

export type CheckResult = {
  state: "paid" | "pending" | "failed";
  amountMinor?: number;
  currency?: string;
  captureRef?: string | null;
  payerEmail?: string | null;
  reason?: string;
};

export interface Gateway {
  readonly provider: PaymentProviderKey;
  checkout(input: CheckoutInput): Promise<CheckoutResult>;
  check(ref: string): Promise<CheckResult>;
  /** Cheap authenticated call to confirm the keys work (Settings → Payments). */
  ping(): Promise<void>;
}

/** A provider said no (bad key, unsupported currency…). `message` is safe to show. */
export class GatewayError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

type Fetch = typeof fetch;
const TIMEOUT_MS = 15_000;

async function call(f: Fetch, url: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await f(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new GatewayError("The payment provider didn't answer. Try again in a moment.");
  }
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = {};
  }
  return { status: res.status, body };
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

// ── Stripe ──────────────────────────────────────────────────────────────────
const STRIPE_API = "https://api.stripe.com/v1";

function form(params: Record<string, string | number | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.append(k, String(v));
  return p.toString();
}

function stripeError(status: number, body: Record<string, unknown>): GatewayError {
  const e = obj(body.error);
  if (status === 401) return new GatewayError("Stripe rejected the API key.", status);
  return new GatewayError(`Stripe: ${str(e.message) ?? `request failed (${status})`}`, status);
}

export function stripeGateway(secretKey: string, f: Fetch = fetch): Gateway {
  const headers = (extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${secretKey}`, "Content-Type": "application/x-www-form-urlencoded", ...extra });
  return {
    provider: "stripe",
    async checkout(i) {
      const { status, body } = await call(f, `${STRIPE_API}/checkout/sessions`, {
        method: "POST",
        headers: headers({ "Idempotency-Key": `checkout-${i.reference}` }),
        body: form({
          mode: "payment",
          success_url: i.returnUrl,
          cancel_url: i.cancelUrl,
          client_reference_id: i.reference,
          customer_email: i.customerEmail ?? undefined,
          "line_items[0][quantity]": 1,
          "line_items[0][price_data][currency]": i.currency.toLowerCase(),
          "line_items[0][price_data][unit_amount]": i.amountMinor,
          "line_items[0][price_data][product_data][name]": i.description.slice(0, 250),
          "metadata[payment]": i.reference,
          "payment_intent_data[metadata][payment]": i.reference,
          "payment_intent_data[description]": i.description.slice(0, 250),
        }),
      });
      if (status >= 400) throw stripeError(status, body);
      const ref = str(body.id);
      const url = str(body.url);
      if (!ref || !url) throw new GatewayError("Stripe didn't return a checkout page.");
      return { ref, url };
    },
    async check(ref) {
      const { status, body } = await call(f, `${STRIPE_API}/checkout/sessions/${encodeURIComponent(ref)}`, { method: "GET", headers: headers() });
      if (status === 404) return { state: "failed", reason: "Checkout session not found." };
      if (status >= 400) throw stripeError(status, body);
      const currency = (str(body.currency) ?? "").toUpperCase();
      const pi = body.payment_intent;
      const base = {
        amountMinor: typeof body.amount_total === "number" ? body.amount_total : undefined,
        currency: currency || undefined,
        captureRef: typeof pi === "string" ? pi : str(obj(pi).id),
        payerEmail: str(obj(body.customer_details).email),
      };
      if (body.payment_status === "paid" || body.payment_status === "no_payment_required") return { state: "paid", ...base };
      if (body.status === "expired") return { state: "failed", reason: "The checkout expired.", ...base };
      return { state: "pending", ...base };
    },
    async ping() {
      const { status, body } = await call(f, `${STRIPE_API}/checkout/sessions?limit=1`, { method: "GET", headers: headers() });
      if (status >= 400) throw stripeError(status, body);
    },
  };
}

// ── PayPal ──────────────────────────────────────────────────────────────────
const paypalBase = (mode: "live" | "sandbox") => (mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");
const tokenCache = new Map<string, { token: string; until: number }>();

function paypalError(status: number, body: Record<string, unknown>): GatewayError {
  if (status === 401) return new GatewayError("PayPal rejected the Client ID or Secret (check Live vs Sandbox).", status);
  const details = Array.isArray(body.details) ? body.details.map((d) => str(obj(d).description) ?? str(obj(d).issue)).filter(Boolean) : [];
  return new GatewayError(`PayPal: ${details[0] ?? str(body.message) ?? `request failed (${status})`}`, status);
}

export function paypalGateway(c: { clientId: string; clientSecret: string; mode: "live" | "sandbox" }, f: Fetch = fetch): Gateway {
  const base = paypalBase(c.mode);
  const cacheKey = `${c.mode}:${c.clientId}`;

  async function token(): Promise<string> {
    const hit = tokenCache.get(cacheKey);
    if (hit && hit.until > Date.now()) return hit.token;
    const { status, body } = await call(f, `${base}/v1/oauth2/token`, {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    });
    if (status >= 400) throw paypalError(status, body);
    const t = str(body.access_token);
    if (!t) throw new GatewayError("PayPal didn't return an access token.");
    const ttl = typeof body.expires_in === "number" ? body.expires_in : 300;
    tokenCache.set(cacheKey, { token: t, until: Date.now() + Math.max(60, ttl - 120) * 1000 });
    return t;
  }

  async function api(method: string, path: string, json?: unknown, requestId?: string) {
    const t = await token();
    return call(f, `${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json", ...(requestId ? { "PayPal-Request-Id": requestId } : {}) },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
  }

  function fromOrder(order: Record<string, unknown>): CheckResult {
    const unit = obj(Array.isArray(order.purchase_units) ? order.purchase_units[0] : undefined);
    const captures = obj(unit.payments).captures;
    const cap = obj(Array.isArray(captures) ? captures[0] : undefined);
    const amount = obj(cap.amount);
    const currency = str(amount.currency_code) ?? str(obj(unit.amount).currency_code) ?? undefined;
    const value = str(amount.value) ?? str(obj(unit.amount).value);
    const base = {
      amountMinor: value && currency ? toMinor(value, currency) : undefined,
      currency,
      captureRef: str(cap.id),
      payerEmail: str(obj(order.payer).email_address),
    };
    if (order.status === "COMPLETED") {
      if (cap.status === "COMPLETED") return { state: "paid", ...base };
      if (cap.status === "DECLINED" || cap.status === "FAILED") return { state: "failed", reason: "PayPal declined the payment.", ...base };
      return { state: "pending", ...base };
    }
    if (order.status === "VOIDED") return { state: "failed", reason: "The PayPal order was voided.", ...base };
    return { state: "pending", ...base };
  }

  return {
    provider: "paypal",
    async checkout(i) {
      const { status, body } = await api(
        "POST",
        "/v2/checkout/orders",
        {
          intent: "CAPTURE",
          purchase_units: [
            {
              reference_id: i.reference,
              custom_id: i.reference,
              description: i.description.slice(0, 127),
              amount: { currency_code: i.currency.toUpperCase(), value: minorToString(i.amountMinor, i.currency) },
            },
          ],
          payment_source: {
            paypal: {
              experience_context: {
                brand_name: i.brandName.slice(0, 127),
                user_action: "PAY_NOW",
                shipping_preference: "NO_SHIPPING",
                return_url: i.returnUrl,
                cancel_url: i.cancelUrl,
              },
              ...(i.customerEmail ? { email_address: i.customerEmail } : {}),
            },
          },
        },
        `checkout-${i.reference}`,
      );
      if (status >= 400) throw paypalError(status, body);
      const links = Array.isArray(body.links) ? body.links.map(obj) : [];
      const url = str(links.find((l) => l.rel === "payer-action" || l.rel === "approve")?.href);
      const ref = str(body.id);
      if (!ref || !url) throw new GatewayError("PayPal didn't return an approval page.");
      return { ref, url };
    },
    async check(ref) {
      const id = encodeURIComponent(ref);
      const got = await api("GET", `/v2/checkout/orders/${id}`);
      if (got.status === 404) return { state: "failed", reason: "PayPal order not found." };
      if (got.status >= 400) throw paypalError(got.status, got.body);
      if (got.body.status !== "APPROVED") return fromOrder(got.body);
      // The buyer approved: take the money now (idempotent per order).
      const cap = await api("POST", `/v2/checkout/orders/${id}/capture`, {}, `capture-${ref}`);
      if (cap.status < 400) return fromOrder(cap.body);
      const issue = Array.isArray(cap.body.details) ? str(obj(cap.body.details[0]).issue) : null;
      if (issue === "ORDER_ALREADY_CAPTURED") {
        const again = await api("GET", `/v2/checkout/orders/${id}`);
        if (again.status < 400) return fromOrder(again.body);
      }
      if (issue === "INSTRUMENT_DECLINED" || issue === "PAYER_ACTION_REQUIRED") return { state: "pending", reason: "PayPal needs the payer to choose another funding source." };
      throw paypalError(cap.status, cap.body);
    },
    async ping() {
      await token();
    },
  };
}

/** Builds a gateway from credentials. Tests replace `make` with a fake. */
export const gateways = {
  make(creds: GatewayCreds): Gateway {
    return creds.provider === "stripe" ? stripeGateway(creds.secretKey) : paypalGateway(creds);
  },
};

/** The platform's own accounts (plan payments), from the environment. */
export function platformCreds(provider: PaymentProviderKey, env: Record<string, string | undefined> = process.env): GatewayCreds | null {
  if (provider === "stripe") {
    const key = env.STRIPE_SECRET_KEY?.trim();
    return key ? { provider: "stripe", secretKey: key } : null;
  }
  const id = env.PAYPAL_CLIENT_ID?.trim();
  const secret = env.PAYPAL_CLIENT_SECRET?.trim();
  return id && secret ? { provider: "paypal", clientId: id, clientSecret: secret, mode: env.PAYPAL_MODE === "live" ? "live" : "sandbox" } : null;
}

export const platformProviders = (env: Record<string, string | undefined> = process.env): PaymentProviderKey[] =>
  (["stripe", "paypal"] as const).filter((p) => platformCreds(p, env) !== null);
