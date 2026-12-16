import { z } from "zod";

/**
 * Client reminders (docs/02 §6h). Config lives in `Tenant.settings.bookingReminders`; it applies
 * to every active booking whose record has an email, not only those made on the booking page.
 */
export const bookingRemindersSchema = z.object({
  enabled: z.boolean().default(false),
  /** How long before the start the reminder goes out. */
  hoursBefore: z.coerce.number().int().min(1, "At least 1 hour").max(168, "At most 7 days (168 hours)").default(24),
  /** Extra line in the email, e.g. "Reply to this email to reschedule." */
  note: z.string().trim().max(500).default(""),
});
export type BookingRemindersConfig = z.output<typeof bookingRemindersSchema>;
export type BookingRemindersInput = z.input<typeof bookingRemindersSchema>;

export const defaultBookingReminders = (): BookingRemindersConfig => ({ enabled: false, hoursBefore: 24, note: "" });

export function readBookingReminders(settings: unknown): BookingRemindersConfig {
  const raw = settings && typeof settings === "object" ? (settings as { bookingReminders?: unknown }).bookingReminders : undefined;
  const r = bookingRemindersSchema.safeParse(raw ?? {});
  return r.success ? r.data : defaultBookingReminders();
}

/** Choices offered in Settings; any 1–168 value is valid. */
export const REMINDER_HOURS = [2, 4, 12, 24, 48, 72] as const;

/** "24 hours" → "tomorrow"-free wording that stays true whatever the hour: "in 24 hours", "in 2 days". */
export function leadTime(hours: number): string {
  if (hours % 24 === 0) return hours === 24 ? "1 day" : `${hours / 24} days`;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}
