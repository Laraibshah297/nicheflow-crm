import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { revalidateTag } from "next/cache";
import { ZodError } from "zod";
import { kickWebhookDispatcher } from "@/server/actions/_dispatch";
import { kpiTag } from "@/server/cache/dashboard";
import { ApiKeyService, type ApiContext } from "@/server/services/api-key.service";

/**
 * REST v1 plumbing (docs/05 §4): Bearer API key → ApiContext, per-key rate limit, Idempotency-Key
 * replay for POST, RFC 7807 problem+json errors, webhook dispatch + KPI revalidation after writes.
 */

export const RATE_LIMIT = 600; // requests per key per minute, per server instance
const MAX_BODY = 256 * 1024;

export class ApiError extends Error {
  constructor(readonly status: number, readonly title: string, detail?: string, readonly extra: Record<string, unknown> = {}) {
    super(detail ?? title);
  }
}

const PROBLEM_TYPES: Record<number, string> = {
  400: "bad-request", 401: "unauthorized", 403: "forbidden", 404: "not-found", 409: "conflict",
  413: "payload-too-large", 415: "unsupported-media-type", 422: "validation-error", 429: "rate-limited", 500: "internal",
};

export function problem(status: number, title: string, detail?: string, extra: Record<string, unknown> = {}, headers: HeadersInit = {}) {
  return new Response(
    JSON.stringify({ type: `https://docs.nicheflow.dev/api/errors#${PROBLEM_TYPES[status] ?? "error"}`, title, status, ...(detail ? { detail } : {}), ...extra }),
    { status, headers: { "content-type": "application/problem+json", ...headers } },
  );
}

function toProblem(e: unknown): Response {
  if (e instanceof ApiError) return problem(e.status, e.title, e.message === e.title ? undefined : e.message, e.extra);
  if (e instanceof ZodError) {
    return problem(422, "Validation failed", "One or more fields are invalid.", {
      errors: e.issues.map((i) => ({ field: i.path.join(".") || null, message: i.message })),
    });
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return problem(409, "Conflict", "A record with that value already exists.");
  if (e instanceof Error && "code" in e && typeof e.code === "string") {
    if (e.code === "NOT_FOUND") return problem(404, "Not found", e.message);
    if (e.code === "FORBIDDEN") return problem(403, "Forbidden", e.message);
    if (e.code === "VALIDATION") return problem(422, "Validation failed", e.message);
    if (e.code === "CONFLICT") return problem(409, "Conflict", e.message);
  }
  console.error("[api] unexpected error", e);
  return problem(500, "Internal error", "Something went wrong. Try again; if it persists, contact support.");
}

// ── Rate limit: fixed 60 s window per key, in memory (per instance; see docs/06) ──
const windows = new Map<string, { start: number; count: number }>();
function rateLimit(keyId: string, now = Date.now()) {
  const w = windows.get(keyId);
  const cur = w && now - w.start < 60_000 ? w : { start: now, count: 0 };
  cur.count++;
  windows.set(keyId, cur);
  if (windows.size > 10_000) for (const [k, v] of windows) if (now - v.start >= 60_000) windows.delete(k);
  const reset = Math.ceil((cur.start + 60_000 - now) / 1000);
  return { ok: cur.count <= RATE_LIMIT, remaining: Math.max(0, RATE_LIMIT - cur.count), reset };
}
export const __resetRateLimit = () => windows.clear();

export type RouteParams<P> = { params: Promise<P> };
type Handler<P> = (req: Request, ctx: ApiContext, params: P, body: unknown) => Promise<{ status?: number; data: unknown; headers?: HeadersInit }>;

async function readBody(req: Request): Promise<unknown> {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  const type = req.headers.get("content-type") ?? "";
  const text = await req.text();
  if (text.length > MAX_BODY) throw new ApiError(413, "Payload too large", `Bodies are limited to ${MAX_BODY / 1024} KB.`);
  if (!text.trim()) return {};
  if (!type.includes("application/json")) throw new ApiError(415, "Unsupported media type", "Send JSON with Content-Type: application/json.");
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "Invalid JSON", "The request body is not valid JSON.");
  }
}

const json = (status: number, data: unknown, headers: HeadersInit = {}) =>
  new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });

/** Wrap a v1 route: auth → rate limit → (idempotency) → handler → JSON | problem. */
export function apiRoute<P = Record<string, never>>(handler: Handler<P>) {
  return async (req: Request, route: RouteParams<P>) => {
    const auth = req.headers.get("authorization") ?? "";
    const token = auth.match(/^Bearer\s+(\S+)$/i)?.[1];
    const ctx = await ApiKeyService.authenticate(token);
    if (!ctx) return problem(401, "Unauthorized", "Send a valid API key: Authorization: Bearer nf_live_…", {}, { "www-authenticate": 'Bearer realm="nicheflow"' });

    const rl = rateLimit(ctx.apiKey.id);
    const rlHeaders = { "x-ratelimit-limit": String(RATE_LIMIT), "x-ratelimit-remaining": String(rl.remaining), "x-ratelimit-reset": String(rl.reset) };
    if (!rl.ok) return problem(429, "Too many requests", `Limit is ${RATE_LIMIT} requests a minute per key.`, {}, { ...rlHeaders, "retry-after": String(rl.reset) });

    const mutating = req.method !== "GET" && req.method !== "HEAD";
    let idem: { id: string } | null = null;
    try {
      const params = await route.params;
      const body = await readBody(req);

      const idemKey = req.method === "POST" ? req.headers.get("idempotency-key") : null;
      if (idemKey !== null) {
        if (!/^[\x21-\x7e]{1,255}$/.test(idemKey)) throw new ApiError(400, "Invalid Idempotency-Key", "Use 1–255 printable ASCII characters, e.g. a UUID.");
        const hash = createHash("sha256").update(`${req.method} ${new URL(req.url).pathname}\n${JSON.stringify(body ?? null)}`).digest("hex");
        const claim = await ApiKeyService.claimIdempotency(ctx.tenantId, ctx.apiKey.id, idemKey, hash);
        if (!claim.created) {
          if (claim.row.requestHash !== hash) throw new ApiError(422, "Idempotency-Key reused", "This key was used with a different request. Use a new key per distinct request.");
          if (claim.row.statusCode === null) throw new ApiError(409, "Request in progress", "A request with this Idempotency-Key is still being processed. Retry shortly.");
          return json(claim.row.statusCode, claim.row.response, { ...rlHeaders, "idempotent-replayed": "true" });
        }
        idem = { id: claim.row.id };
      }

      const out = await handler(req, ctx, params, body);
      const status = out.status ?? 200;
      if (idem) await ApiKeyService.completeIdempotency(ctx.tenantId, idem.id, status, (out.data ?? null) as Prisma.InputJsonValue);
      if (mutating) {
        revalidateTag(kpiTag(ctx.tenantId));
        kickWebhookDispatcher();
      }
      return json(status, out.data, { ...rlHeaders, ...out.headers });
    } catch (e) {
      if (idem) await ApiKeyService.releaseIdempotency(ctx.tenantId, idem.id).catch(() => undefined);
      const res = toProblem(e);
      for (const [k, v] of Object.entries(rlHeaders)) res.headers.set(k, v);
      return res;
    }
  };
}

// ── Query helpers ──

export function pageParams(url: URL, max = 100, def = 25) {
  const raw = url.searchParams.get("limit");
  const limit = raw === null ? def : Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) throw new ApiError(400, "Invalid limit", `limit must be an integer 1–${max}.`);
  const cursor = url.searchParams.get("cursor")?.slice(0, 40) || undefined;
  return { limit, cursor };
}

export function oneOf<T extends string>(url: URL, name: string, allowed: readonly T[]): T | undefined {
  const v = url.searchParams.get(name);
  if (v === null || v === "") return undefined;
  if (!(allowed as readonly string[]).includes(v)) throw new ApiError(400, `Invalid ${name}`, `${name} must be one of: ${allowed.join(", ")}.`);
  return v as T;
}

export function isoDateTime(url: URL, name: string): Date | undefined {
  const v = url.searchParams.get(name);
  if (!v) return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ApiError(400, `Invalid ${name}`, `${name} must be an ISO 8601 date or date-time.`);
  return d;
}

export function requireObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Invalid body", "Send a JSON object.");
  return body as Record<string, unknown>;
}
