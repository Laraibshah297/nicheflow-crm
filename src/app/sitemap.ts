import type { MetadataRoute } from "next";
import { appBaseUrl } from "@/lib/email";

// The public URL comes from the runtime environment, not the build machine.
export const dynamic = "force-dynamic";

/** Public pages only. Booking pages belong to customers and are linked from their own sites. */
export const PUBLIC_PAGES = ["/", "/pricing", "/signup", "/login", "/terms", "/privacy"] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const base = appBaseUrl();
  return PUBLIC_PAGES.map((path) => ({ url: `${base}${path === "/" ? "" : path}`, changeFrequency: "weekly", priority: path === "/" ? 1 : 0.5 }));
}
