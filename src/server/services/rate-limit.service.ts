import { rateLimitRepository } from "@/server/repositories/rate-limit.repository";

/**
 * Fixed-window rate limiting shared by every server instance (docs/06 §3). The default store is
 * Postgres (`rate_limit_buckets`, one upsert per hit); `RATE_LIMIT_STORE=memory` keeps counters in
 * process (single instance / tests). If the store fails, requests are allowed (fail open) and the
 * error is logged: an outage of the limiter must not take the API down with it.
 */

export type RateLimitStore = {
  hit(key: string, windowStart: Date): Promise<number>;
  peek(key: string, windowStart: Date): Promise<number>;
  reset(key: string): Promise<unknown>;
};

const mem = new Map<string, { start: number; count: number }>();
export const memoryStore: RateLimitStore = {
  async hit(key, ws) {
    const cur = mem.get(key);
    const next = cur && cur.start === ws.getTime() ? { start: cur.start, count: cur.count + 1 } : { start: ws.getTime(), count: 1 };
    mem.set(key, next);
    if (mem.size > 50_000) for (const [k, v] of mem) if (v.start < ws.getTime()) mem.delete(k);
    return next.count;
  },
  async peek(key, ws) {
    const cur = mem.get(key);
    return cur && cur.start === ws.getTime() ? cur.count : 0;
  },
  async reset(key) {
    mem.delete(key);
  },
};

const postgresStore: RateLimitStore = rateLimitRepository;

let override: RateLimitStore | null = null;
/** Tests only. */
export const __setRateLimitStore = (s: RateLimitStore | null) => {
  override = s;
  mem.clear();
};

function store(): RateLimitStore {
  return override ?? (process.env.RATE_LIMIT_STORE === "memory" ? memoryStore : postgresStore);
}

export type RateLimitResult = { ok: boolean; count: number; limit: number; remaining: number; resetSec: number };

const windowOf = (windowMs: number, now: number) => new Date(Math.floor(now / windowMs) * windowMs);

function result(count: number, limit: number, ws: Date, windowMs: number, now: number): RateLimitResult {
  return { ok: count <= limit, count, limit, remaining: Math.max(0, limit - count), resetSec: Math.max(1, Math.ceil((ws.getTime() + windowMs - now) / 1000)) };
}

export const RateLimiter = {
  /** Count one hit for `key`; `ok` is false once more than `limit` hits fall in this window. */
  async hit(key: string, limit: number, windowMs: number, now = Date.now()): Promise<RateLimitResult> {
    const ws = windowOf(windowMs, now);
    try {
      return result(await store().hit(key, ws), limit, ws, windowMs, now);
    } catch (e) {
      console.error("[rate-limit] store failed; allowing request", e);
      return result(0, limit, ws, windowMs, now);
    }
  },

  /** Would one more hit be allowed? (Doesn't count.) */
  async check(key: string, limit: number, windowMs: number, now = Date.now()): Promise<RateLimitResult> {
    const ws = windowOf(windowMs, now);
    try {
      const n = await store().peek(key, ws);
      return { ...result(n, limit, ws, windowMs, now), ok: n < limit };
    } catch (e) {
      console.error("[rate-limit] store failed; allowing request", e);
      return result(0, limit, ws, windowMs, now);
    }
  },

  async reset(key: string) {
    await store().reset(key).catch((e: unknown) => console.error("[rate-limit] reset failed", e));
  },
};

/** Sign-in: 10 failed attempts per email per 15 minutes, 100 per IP. Sign-up: 10 per IP per hour. */
export const LOGIN_LIMIT = { perEmail: 10, perIp: 100, windowMs: 15 * 60_000 };
export const SIGNUP_LIMIT = { perIp: 10, windowMs: 60 * 60_000 };
/** "Forgot password" requests: a few per address, more per network, per hour. */
export const RESET_LIMIT = { perEmail: 3, perIp: 20, windowMs: 60 * 60_000 };
