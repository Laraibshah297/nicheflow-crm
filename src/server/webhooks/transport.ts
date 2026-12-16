import http from "node:http";
import https from "node:https";
import { signWebhook } from "@/lib/crypto";
import { guardedLookup } from "./url-guard";

export const WEBHOOK_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 4096;

export type SendResult = { status: number | null; ok: boolean; body: string; durationMs: number; error?: string };

/**
 * POST one signed webhook (docs/05 §5 "Headers & signature"). Redirects are not followed (a 3xx
 * is a failure), the connect goes through the SSRF-guarded DNS lookup, and only the first 4 KB of
 * the response is kept for the delivery log.
 */
export function postSignedWebhook(opts: {
  url: string;
  secret: string;
  event: string;
  deliveryId: string;
  body: string;
  timeoutMs?: number;
  now?: Date;
}): Promise<SendResult> {
  const started = performance.now();
  const timestamp = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const elapsed = () => Math.round(performance.now() - started);
  return new Promise((resolve) => {
    let settled = false;
    const done = (r: Omit<SendResult, "durationMs">) => {
      if (settled) return;
      settled = true;
      resolve({ ...r, durationMs: elapsed() });
    };
    let url: URL;
    try {
      url = new URL(opts.url);
    } catch {
      return done({ status: null, ok: false, body: "", error: "Invalid URL" });
    }
    const client = url.protocol === "https:" ? https : url.protocol === "http:" ? http : null;
    if (!client) return done({ status: null, ok: false, body: "", error: "Unsupported protocol" });

    const req = client.request(
      url,
      {
        method: "POST",
        lookup: guardedLookup as never,
        timeout: opts.timeoutMs ?? WEBHOOK_TIMEOUT_MS,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(opts.body),
          "User-Agent": "NicheFlow-Webhooks/1.0",
          "X-NicheFlow-Event": opts.event,
          "X-NicheFlow-Delivery": opts.deliveryId,
          "X-NicheFlow-Timestamp": String(timestamp),
          "X-NicheFlow-Signature": signWebhook(opts.secret, timestamp, opts.body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          if (size < MAX_RESPONSE_BYTES) chunks.push(c.subarray(0, MAX_RESPONSE_BYTES - size));
          size += c.length;
        });
        res.on("end", () => {
          const status = res.statusCode ?? null;
          done({ status, ok: status !== null && status >= 200 && status < 300, body: Buffer.concat(chunks).toString("utf8") });
        });
        res.on("error", (e) => done({ status: res.statusCode ?? null, ok: false, body: "", error: e.message }));
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error(`Timed out after ${(opts.timeoutMs ?? WEBHOOK_TIMEOUT_MS) / 1000}s`));
    });
    req.on("error", (e: NodeJS.ErrnoException) => done({ status: null, ok: false, body: "", error: e.message || e.code || "Connection failed" }));
    req.end(opts.body);
  });
}
