import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

/**
 * Content-Security-Policy. Next.js streams its payload in inline <script> tags and next-themes sets
 * the theme before paint inline too, so scripts allow 'unsafe-inline' (no third-party origins).
 * Everything else is first-party only. Google sign-in posts a form that redirects to Google.
 * Framing is controlled by `frame-ancestors` alone (it supersedes X-Frame-Options in every current
 * browser), so the booking page can relax it without fighting a second header.
 */
function csp(frameAncestors: string) {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "form-action 'self' https://accounts.google.com",
    `frame-ancestors ${frameAncestors}`,
    "base-uri 'self'",
    "object-src 'none'",
    "worker-src 'self' blob:",
  ].join("; ");
}

const common = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  // Ignored by browsers over plain http, so it is safe for local `next start` too.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: [...common, { key: "Content-Security-Policy", value: csp("'none'") }] },
      // The public booking page may be embedded in the business's own website (an <iframe>).
      // The manage page (with its token) stays un-embeddable.
      {
        source: "/book/:slug",
        headers: [{ key: "Content-Security-Policy", value: csp("*") }],
      },
      // Links with tokens in the path: never send them on as a referrer, never cache.
      ...["/book/:slug/manage/:path*", "/share/:path*", "/invite/:path*", "/reset-password/:path*", "/verify-email/:path*"].map((source) => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "private, no-store" }],
      })),
    ];
  },
};

export default nextConfig;
