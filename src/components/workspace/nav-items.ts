import type { Role } from "@/lib/rbac";
import type { TermKey } from "@/types/blueprint";

/**
 * Generic navigation. Labels come from terminology at render time, so the same list reads
 * "Patients / Treatment Plans / Appointments" or "Vehicles / Job Cards / Bookings".
 */
export type NavItem = {
  href: string; // relative to /w/[slug]
  icon: "LayoutDashboard" | "Users" | "Kanban" | "CalendarDays" | "ListChecks" | "Receipt" | "Trash2" | "Settings";
  label: { term: TermKey; plural: true } | { text: string };
  minRole?: Role;
  /** Phase in which the page ships; shown as "Soon" until then. */
  available: boolean;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "", icon: "LayoutDashboard", label: { text: "Overview" }, available: true },
  { href: "/entities", icon: "Users", label: { term: "entity", plural: true }, available: true },
  { href: "/pipeline", icon: "Kanban", label: { term: "deal", plural: true }, available: true },
  { href: "/bookings", icon: "CalendarDays", label: { term: "booking", plural: true }, available: true },
  { href: "/tasks", icon: "ListChecks", label: { term: "task", plural: true }, available: true },
  { href: "/invoices", icon: "Receipt", label: { term: "invoice", plural: true }, available: true },
  { href: "/trash", icon: "Trash2", label: { text: "Trash" }, minRole: "MANAGER", available: true },
  { href: "/settings", icon: "Settings", label: { text: "Settings" }, minRole: "ADMIN", available: true },
];
