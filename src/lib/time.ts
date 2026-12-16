import { addDaysIso, todayIn, zonedParts } from "./kpi";

/**
 * Wall-clock helpers for a workspace time zone. Forms send local "YYYY-MM-DD" + "HH:MM"; the
 * server stores UTC instants. Pure and client-safe.
 */
const pad = (n: number) => String(n).padStart(2, "0");

const offsetMs = (date: Date, tz: string) => {
  const p = zonedParts(date, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
};

/** The UTC instant of local `date` `time` in `tz` (DST-safe: offset re-checked at the result). */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = guess - offsetMs(new Date(guess), tz);
  return new Date(guess - offsetMs(new Date(first), tz));
}

/** Local date and time of an instant in `tz`. */
export function localParts(instant: Date | string, tz: string): { date: string; time: string; minutes: number; weekday: number } {
  const dt = typeof instant === "string" ? new Date(instant) : instant;
  const p = zonedParts(dt, tz);
  const date = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  const hour = p.hour === 24 ? 0 : p.hour;
  return { date, time: `${pad(hour)}:${pad(p.minute)}`, minutes: hour * 60 + p.minute, weekday: (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7 };
}

/** Monday ("YYYY-MM-DD") of the week containing `date`. */
export function weekStart(date: string): string {
  const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon=0
  return addDaysIso(date, -dow);
}

export const isIsoDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export { addDaysIso, todayIn };
