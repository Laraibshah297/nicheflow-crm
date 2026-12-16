import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * "Export CSV" link for the list it sits on. `params` are the page's current filters, so the file
 * holds what is on screen (all pages of it). A plain download link: works without JavaScript.
 */
export function ExportButton({ slug, resource, params, label = "Export CSV" }: {
  slug: string;
  resource: "entities" | "deals" | "bookings" | "tasks" | "invoices" | "quotes";
  params?: Record<string, string | string[] | undefined>;
  label?: string;
}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (typeof v === "string" && v && !["open", "new", "cursor", "entity", "date", "time"].includes(k)) p.set(k, v);
  }
  const href = `/api/w/${slug}/export/${resource}${p.size ? `?${p}` : ""}`;
  return (
    <Button variant="outline" size="sm" asChild>
      <a href={href} download data-export={resource}>
        <Download aria-hidden /> {label}
      </a>
    </Button>
  );
}
