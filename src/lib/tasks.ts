import { localParts, todayIn, zonedToUtc } from "./time";

/**
 * Task due dates. All-day tasks store the calendar date at 12:00 UTC (never shifts a day in any
 * zone); timed tasks store the exact instant. Pure and client-safe.
 */
export const allDayInstant = (isoDate: string) => new Date(`${isoDate}T12:00:00Z`);

export function dueInstant(date: string, time: string | undefined, tz: string): { dueAt: Date; dueAllDay: boolean } {
  return time ? { dueAt: zonedToUtc(date, time, tz), dueAllDay: false } : { dueAt: allDayInstant(date), dueAllDay: true };
}

export type DueWhen = "overdue" | "today" | "soon" | "later" | "none";

/** Local date/time and urgency of a due date, as seen in `tz` at `now`. */
export function taskDue(dueAt: Date | string | null, allDay: boolean, tz: string, now = new Date()): { date: string | null; time: string | null; when: DueWhen } {
  if (!dueAt) return { date: null, time: null, when: "none" };
  const d = typeof dueAt === "string" ? new Date(dueAt) : dueAt;
  const today = todayIn(tz, now);
  const date = allDay ? d.toISOString().slice(0, 10) : localParts(d, tz).date;
  const time = allDay ? null : localParts(d, tz).time;
  const overdue = allDay ? date < today : d.getTime() < now.getTime();
  const soonLimit = new Date(`${today}T00:00:00Z`).getTime() + 8 * 86_400_000;
  const when: DueWhen = overdue ? "overdue" : date === today ? "today" : new Date(`${date}T00:00:00Z`).getTime() < soonLimit ? "soon" : "later";
  return { date, time, when };
}

/** "Today 15:30", "Tomorrow", "Mon, Dec 21", "Dec 21, 2027". */
export function dueLabel(dueAt: Date | string | null, allDay: boolean, tz: string, now = new Date()): string {
  const { date, time } = taskDue(dueAt, allDay, tz, now);
  if (!date) return "No date";
  const today = todayIn(tz, now);
  const diff = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const day =
    diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday"
    : new Intl.DateTimeFormat("en", { timeZone: "UTC", ...(Math.abs(diff) < 180 ? { weekday: "short", month: "short", day: "numeric" } : { dateStyle: "medium" }) }).format(new Date(`${date}T00:00:00Z`));
  return time ? `${day} ${time}` : day;
}
