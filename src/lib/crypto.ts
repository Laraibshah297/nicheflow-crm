import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Server-side crypto helpers (docs/02 §6.2, docs/05 §5):
 *  - AES-256-GCM for webhook signing secrets at rest (`iv:tag:ciphertext`, base64 parts)
 *  - HMAC-SHA256 webhook signatures over `${timestamp}.${rawBody}` → `v1=<hex>`
 *  - random tokens + SHA-256 hashes for invitations (only the hash is stored)
 */

function encryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  const key = raw ? Buffer.from(raw, "base64") : Buffer.alloc(0);
  if (key.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32).");
  return key;
}

export function encryptSecret(plain: string, key: Buffer = encryptionKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ct].map((b) => b.toString("base64")).join(":");
}

export function decryptSecret(enc: string, key: Buffer = encryptionKey()): string {
  const [iv, tag, ct] = enc.split(":").map((p) => Buffer.from(p, "base64"));
  if (!iv?.length || !tag?.length || !ct) throw new Error("Malformed encrypted secret.");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString("base64url")}`;
export const newToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

export function signWebhook(secret: string, timestamp: number, rawBody: string): string {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}

/** Receiver-side check (used by tests and documented for n8n): signature + 5-minute replay window. */
export function verifyWebhook(
  secret: string,
  timestamp: string | number,
  rawBody: string,
  header: string,
  nowMs = Date.now(),
  toleranceSec = 300,
): boolean {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > toleranceSec) return false;
  const expected = Buffer.from(signWebhook(secret, ts, rawBody));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
