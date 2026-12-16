import { z } from "zod";
import type { Terminology } from "@/types/blueprint";

/**
 * Notification types (docs/02 §6c). In-app notifications are always created; email is per-member
 * opt-out, stored in `Membership.notificationPrefs` as `{ email: { [type]: boolean } }`.
 */
export const NOTIFICATION_TYPES = ["task.assigned", "task.due", "entity.assigned", "deal.assigned", "booking.assigned", "quote.responded"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const isNotificationType = (v: string): v is NotificationType => (NOTIFICATION_TYPES as readonly string[]).includes(v);

/** Labels for the preferences form, in the workspace's own words. */
export function notificationLabel(type: NotificationType, t: Terminology): string {
  const lower = (k: keyof Terminology) => t[k].singular.toLowerCase();
  switch (type) {
    case "task.assigned":
      return `A ${lower("task")} is assigned to me`;
    case "task.due":
      return `One of my ${t.task.plural.toLowerCase()} is due`;
    case "entity.assigned":
      return `A ${lower("entity")} is assigned to me`;
    case "deal.assigned":
      return `A ${lower("deal")} is assigned to me`;
    case "booking.assigned":
      return `A ${lower("booking")} is assigned to me`;
    case "quote.responded":
      return `A client accepts or declines a ${lower("quote")} on my ${t.entity.plural.toLowerCase()}`;
  }
}

export const notificationPrefsSchema = z.object({
  email: z.record(z.enum(NOTIFICATION_TYPES), z.boolean()).default({}),
});
export type NotificationPrefs = z.infer<typeof notificationPrefsSchema>;

/** Read stored prefs defensively: unknown keys and non-boolean values are dropped, the rest kept. */
export function readPrefs(raw: unknown): NotificationPrefs {
  const email = raw && typeof raw === "object" && "email" in raw ? (raw as { email: unknown }).email : null;
  const out: NotificationPrefs = { email: {} };
  if (email && typeof email === "object") {
    for (const t of NOTIFICATION_TYPES) {
      const v = (email as Record<string, unknown>)[t];
      if (typeof v === "boolean") out.email[t] = v;
    }
  }
  return out;
}

/** Email is on unless the member turned it off. */
export const emailEnabled = (prefs: unknown, type: NotificationType) => readPrefs(prefs).email[type] !== false;
