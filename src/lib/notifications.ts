import { z } from "zod";
import type { Terminology } from "@/types/blueprint";

/**
 * Notification types (docs/02 §6c). In-app notifications are always created; email is per-member
 * opt-out, stored in `Membership.notificationPrefs` as `{ email: { [type]: boolean } }`.
 */
export const NOTIFICATION_TYPES = ["task.assigned", "task.due", "entity.assigned", "deal.assigned", "booking.assigned", "booking.requested", "quote.responded", "invoice.paid"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const isNotificationType = (v: string): v is NotificationType => (NOTIFICATION_TYPES as readonly string[]).includes(v);

/** Labels for the preferences form, in the workspace's own words. */
export function notificationLabel(type: NotificationType, t: Terminology): string {
  const lower = (k: keyof Terminology) => t[k].singular.toLowerCase();
  const a = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
  const A = (word: string) => `${/^[aeiou]/i.test(word) ? "An" : "A"} ${word}`;
  switch (type) {
    case "task.assigned":
      return `${A(lower("task"))} is assigned to me`;
    case "task.due":
      return `One of my ${t.task.plural.toLowerCase()} is due`;
    case "entity.assigned":
      return `${A(lower("entity"))} is assigned to me`;
    case "deal.assigned":
      return `${A(lower("deal"))} is assigned to me`;
    case "booking.assigned":
      return `${A(lower("booking"))} is assigned to me`;
    case "booking.requested":
      return `A client books, confirms or cancels ${a(lower("booking"))} online`;
    case "quote.responded":
      return `A client accepts or declines ${a(lower("quote"))} on my ${t.entity.plural.toLowerCase()}`;
    case "invoice.paid":
      return `A client pays ${a(lower("invoice"))} online on my ${t.entity.plural.toLowerCase()}`;
  }
}

/**
 * Digest email (docs/02 §6f): a summary at 07:00 workspace time — daily, weekly (Mondays) or off.
 * Default daily; empty digests are never sent.
 */
export const DIGEST_FREQUENCIES = ["daily", "weekly", "off"] as const;
export type DigestFrequency = (typeof DIGEST_FREQUENCIES)[number];
export const DEFAULT_DIGEST: DigestFrequency = "daily";
/** Digests go out from 07:00 local; a run after noon skips the day rather than say "good morning" at night. */
export const DIGEST_HOUR = 7;
export const DIGEST_LAST_HOUR = 12;

/** A partial update: only the parts sent are changed (see `mergePrefs`). */
export const notificationPrefsSchema = z.object({
  email: z.partialRecord(z.enum(NOTIFICATION_TYPES), z.boolean()).optional(),
  digest: z.enum(DIGEST_FREQUENCIES).optional(),
});
export type NotificationPrefsInput = z.infer<typeof notificationPrefsSchema>;
export type NotificationPrefs = { email: Partial<Record<NotificationType, boolean>>; digest: DigestFrequency };

export function mergePrefs(stored: unknown, update: NotificationPrefsInput): NotificationPrefs {
  const cur = readPrefs(stored);
  return { email: update.email ?? cur.email, digest: update.digest ?? cur.digest };
}

/** Read stored prefs defensively: unknown keys and non-boolean values are dropped, the rest kept. */
export function readPrefs(raw: unknown): NotificationPrefs {
  const email = raw && typeof raw === "object" && "email" in raw ? (raw as { email: unknown }).email : null;
  const digest = raw && typeof raw === "object" && "digest" in raw ? (raw as { digest: unknown }).digest : null;
  const out: NotificationPrefs = { email: {}, digest: (DIGEST_FREQUENCIES as readonly unknown[]).includes(digest) ? (digest as DigestFrequency) : DEFAULT_DIGEST };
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
