/**
 * Best-effort client address for rate limiting: the first `X-Forwarded-For` hop (set by Vercel and
 * most proxies), else `X-Real-IP`. Never used for anything but counting, so spoofing only lets a
 * caller spread its own attempts — the per-email limit still applies.
 */
export function clientIp(headers: Pick<Headers, "get">): string {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = fwd || headers.get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 64);
}
