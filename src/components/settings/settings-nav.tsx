"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export const SETTINGS_TABS = [
  { href: "", label: "General" },
  { href: "/pipelines", label: "Pipelines" },
  { href: "/fields", label: "Fields" },
  { href: "/terminology", label: "Terminology" },
  { href: "/members", label: "Members" },
  { href: "/webhooks", label: "Webhooks" },
  { href: "/automations", label: "Automations" },
  { href: "/booking-page", label: "Booking page" },
  { href: "/payments", label: "Payments" },
  { href: "/api", label: "API" },
  { href: "/plan", label: "Plan & usage" },
] as const;

export function SettingsNav({ slug }: { slug: string }) {
  const pathname = usePathname();
  const base = `/w/${slug}/settings`;
  return (
    <nav aria-label="Settings" className="relative -mx-1 overflow-x-auto">
      <ul className="flex min-w-max gap-1 border-b px-1">
        {SETTINGS_TABS.map((t) => {
          const href = base + t.href;
          const active = t.href === "" ? pathname === base : pathname.startsWith(href);
          return (
            <li key={t.href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex border-b-2 px-3 py-2 text-sm transition-colors",
                  active ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
