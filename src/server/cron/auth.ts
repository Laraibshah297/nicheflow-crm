import { timingSafeEqual } from "node:crypto";

/** `Authorization: Bearer <CRON_SECRET>` check for /api/cron/* (Vercel Cron sends exactly this). */
export function isCronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret === "replace-me") return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
