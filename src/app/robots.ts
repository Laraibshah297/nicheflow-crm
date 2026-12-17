import type { MetadataRoute } from "next";
import { appBaseUrl } from "@/lib/email";

// The public URL comes from the runtime environment, not the build machine.
export const dynamic = "force-dynamic";

/** Public marketing and booking pages may be indexed; the app, tokens and APIs may not. */
export default function robots(): MetadataRoute.Robots {
  const base = appBaseUrl();
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/book/"],
        disallow: ["/w/", "/app", "/account", "/admin", "/verify-email/", "/onboarding", "/print/", "/share/", "/invite/", "/reset-password/", "/api/", "/book/*/manage/"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
