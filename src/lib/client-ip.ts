/**
 * Client address for rate limiting. `X-Forwarded-For` is a list each proxy appends to, so only the
 * entries added by *our* proxies can be trusted: with `TRUSTED_PROXY_HOPS=n` (default 1, one proxy
 * such as nginx, Caddy, Fly or Vercel) the client is the n-th entry from the right. Anything a caller
 * puts at the left of the header is ignored, so it can't spread its attempts over fake addresses.
 * `TRUSTED_PROXY_HOPS=0` means the app is exposed directly: forwarding headers are ignored.
 */
export function clientIp(headers: Pick<Headers, "get">, env: Record<string, string | undefined> = process.env): string {
  const hops = proxyHops(env.TRUSTED_PROXY_HOPS);
  if (hops === 0) return "direct";
  const list = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const fwd = list.length ? list[Math.max(0, list.length - hops)] : undefined;
  const ip = fwd || headers.get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 64);
}

function proxyHops(raw: string | undefined): number {
  const n = Number(raw ?? "1");
  return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 1;
}
