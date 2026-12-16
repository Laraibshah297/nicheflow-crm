import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";

/**
 * SSRF guard for outbound webhooks (docs/02 §6.2). Two layers:
 *  1. `checkWebhookUrl` — syntax, scheme (https in production) and literal private hosts, at save time.
 *  2. `guardedLookup` — a DNS `lookup` passed to the HTTP client, so the address that is actually
 *     connected to is checked (defeats DNS-rebinding between validation and send).
 *
 * `WEBHOOK_ALLOW_PRIVATE_URLS=true` disables both (local development with a receiver on localhost).
 */
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32]] as const)
  blocked.addSubnet(net, prefix, "ipv6");

export const allowPrivateUrls = () => process.env.WEBHOOK_ALLOW_PRIVATE_URLS === "true";

export function isPrivateAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) return blocked.check(address, "ipv4");
  if (v === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    return mapped ? blocked.check(mapped[1], "ipv4") : blocked.check(address, "ipv6");
  }
  return true; // not an IP: treat as unsafe
}

export class UnsafeUrlError extends Error {
  readonly code = "VALIDATION";
}

/** Returns the normalised URL or throws UnsafeUrlError with a user-facing message. */
export function checkWebhookUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new UnsafeUrlError("Enter a full URL, e.g. https://hooks.example.com/nicheflow.");
  }
  const allowPrivate = allowPrivateUrls();
  if (url.protocol !== "https:" && !(url.protocol === "http:" && (allowPrivate || process.env.NODE_ENV !== "production")))
    throw new UnsafeUrlError("Webhook URLs must use https.");
  if (url.username || url.password) throw new UnsafeUrlError("Put credentials in the receiver, not in the URL.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!allowPrivate && (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || (isIP(host) && isPrivateAddress(host))))
    throw new UnsafeUrlError("Private and local network addresses aren't allowed.");
  return url.toString();
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** Drop-in `lookup` for http(s).request that refuses private destinations. */
export function guardedLookup(hostname: string, options: object, cb: LookupCb): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, "");
    const list = addresses as LookupAddress[];
    if (!allowPrivateUrls() && list.some((a) => isPrivateAddress(a.address))) {
      const e: NodeJS.ErrnoException = new Error(`Refused to connect to a private address for ${hostname}.`);
      e.code = "EPRIVATE";
      return cb(e, "");
    }
    if ((options as { all?: boolean }).all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}
