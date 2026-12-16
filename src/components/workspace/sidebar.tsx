"use client";

import { CalendarDays, Kanban, LayoutDashboard, ListChecks, Receipt, Settings, Trash2, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useNiche } from "@/components/providers/niche-provider";
import { hasRole } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { NAV_ITEMS, type NavItem } from "./nav-items";

const ICONS: Record<NavItem["icon"], LucideIcon> = { LayoutDashboard, Users, Kanban, CalendarDays, ListChecks, Receipt, Trash2, Settings };

export function SidebarNav() {
  const { t, workspace, role } = useNiche();
  const pathname = usePathname();
  const base = `/w/${workspace.slug}`;

  return (
    <nav aria-label="Workspace" className="grid gap-0.5">
      {NAV_ITEMS.filter((i) => !i.minRole || hasRole(role, i.minRole)).map((item) => {
        const Icon = ICONS[item.icon];
        const label = "term" in item.label ? t(`${item.label.term}.plural`) : item.label.text;
        const href = base + item.href;
        const active = item.href === "" ? pathname === base : pathname.startsWith(href);
        const cls = cn(
          "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
          active ? "bg-accent font-medium text-accent-foreground" : "text-sidebar-foreground/80 hover:bg-secondary",
          !item.available && "cursor-not-allowed opacity-50 hover:bg-transparent",
        );
        return item.available ? (
          <Link key={item.icon} href={href} className={cls} aria-current={active ? "page" : undefined}>
            <Icon className="size-4" aria-hidden /> {label}
          </Link>
        ) : (
          <span key={item.icon} className={cls} aria-disabled="true">
            <Icon className="size-4" aria-hidden /> {label}
            <span className="ml-auto rounded bg-secondary px-1.5 text-[10px] uppercase tracking-wide">Soon</span>
          </span>
        );
      })}
    </nav>
  );
}
