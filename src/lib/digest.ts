import { appLink, renderEmail, type EmailContent } from "@/lib/email";
import { formatMoney } from "@/lib/format";
import { DIGEST_HOUR, DIGEST_LAST_HOUR, type DigestFrequency } from "@/lib/notifications";
import { taskDue } from "@/lib/tasks";
import { addDaysIso, localParts, todayIn, zonedToUtc } from "@/lib/time";
import type { Terminology } from "@/types/blueprint";

/**
 * Digest emails (docs/02 §6f). Pure: which period is due, its time windows, and the email built
 * from already-loaded data. The service does the I/O.
 */

export type DigestPeriod = {
  frequency: Exclude<DigestFrequency, "off">;
  /** Claim key stored on the membership: `d:<date>` or `w:<monday>`. */
  key: string;
  /** Agenda: local dates first..last (inclusive). */
  first: string;
  last: string;
  /** "What happened" window: local dates prevFrom..prevTo (prevTo exclusive). */
  prevFrom: string;
  prevTo: string;
};

/**
 * The digest due at `now` in `tz`, or null: only between 07:00 and 12:00 local (a missed morning is
 * skipped, not sent at night), and weekly digests only on Mondays. `force` (the "send me one now" button) skips both checks.
 */
export function digestPeriod(frequency: DigestFrequency, now: Date, tz: string, force = false): DigestPeriod | null {
  if (frequency === "off") return null;
  const lp = localParts(now, tz);
  if (!force && (lp.minutes < DIGEST_HOUR * 60 || lp.minutes >= DIGEST_LAST_HOUR * 60)) return null;
  const today = lp.date;
  if (frequency === "daily") return { frequency, key: `d:${today}`, first: today, last: today, prevFrom: addDaysIso(today, -1), prevTo: today };
  if (!force && lp.weekday !== 0) return null;
  return { frequency, key: `w:${today}`, first: today, last: addDaysIso(today, 6), prevFrom: addDaysIso(today, -7), prevTo: today };
}

/** UTC instants for the queries. `taskCutoff` is loose (all-day tasks sit at 12:00 UTC); rows are re-filtered by local date. */
export function digestWindows(p: DigestPeriod, tz: string) {
  return {
    agendaFrom: zonedToUtc(p.first, "00:00", tz),
    agendaTo: zonedToUtc(addDaysIso(p.last, 1), "00:00", tz),
    prevFrom: zonedToUtc(p.prevFrom, "00:00", tz),
    prevTo: zonedToUtc(p.prevTo, "00:00", tz),
    taskCutoff: new Date(`${addDaysIso(p.last, 2)}T00:00:00Z`),
  };
}

export type DigestTask = { title: string; dueAt: Date; dueAllDay: boolean; entityName: string | null };
export type DigestBooking = { title: string; startsAt: Date; resource: string | null; entityName: string | null };
export type WorkspaceNumbers = {
  newEntities: number;
  newDeals: { count: number; value: number };
  won: { count: number; value: number };
  lost: number;
  paid: { count: number; total: number };
  overdue: { count: number; total: number };
};
export type DigestData = { tasks: DigestTask[]; bookings: DigestBooking[]; unread: number; workspace: WorkspaceNumbers | null };

export const DIGEST_ROWS = 20;

const plural = (n: number, t: { singular: string; plural: string }) => `${n} ${(n === 1 ? t.singular : t.plural).toLowerCase()}`;
const weekday = (date: string) => new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short" }).format(new Date(`${date}T00:00:00Z`));
const shortDate = (date: string) => new Intl.DateTimeFormat("en", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));
const longDate = (date: string) => new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));

export type BuiltDigest = { empty: boolean; content: EmailContent; counts: { overdue: number; due: number; bookings: number } };

export function buildDigest(args: {
  data: DigestData;
  period: DigestPeriod;
  tenant: { name: string; slug: string; timezone: string; currency: string };
  terms: Terminology;
  recipientName: string | null;
  now: Date;
}): BuiltDigest {
  const { data, period, tenant, terms, now } = args;
  const tz = tenant.timezone;
  const daily = period.frequency === "daily";
  const money = (n: number) => formatMoney(n, { currency: tenant.currency, timezone: tz });
  const today = todayIn(tz, now);

  // Agenda: overdue tasks first, then tasks and bookings of the period in time order.
  type Row = { sort: string; when: string; what: string };
  const overdue: Row[] = [];
  const upcoming: Row[] = [];
  for (const t of data.tasks) {
    const d = taskDue(t.dueAt, t.dueAllDay, tz, now);
    if (!d.date) continue;
    const what = `${terms.task.singular}: ${t.title}${t.entityName ? ` — ${t.entityName}` : ""}`;
    if (d.when === "overdue") overdue.push({ sort: `${d.date} ${d.time ?? ""}`, when: `Overdue · ${d.date === today ? "today" : shortDate(d.date)}${d.time ? ` ${d.time}` : ""}`, what });
    else if (d.date >= period.first && d.date <= period.last) {
      upcoming.push({ sort: `${d.date} ${d.time ?? "99:99"}`, when: daily ? (d.time ?? "Today") : `${weekday(d.date)}${d.time ? ` ${d.time}` : ""}`, what });
    }
  }
  for (const b of data.bookings) {
    const lp = localParts(b.startsAt, tz);
    if (lp.date < period.first || lp.date > period.last) continue;
    upcoming.push({
      sort: `${lp.date} ${lp.time}`,
      when: daily ? lp.time : `${weekday(lp.date)} ${lp.time}`,
      what: `${terms.booking.singular}: ${b.title}${b.entityName ? ` — ${b.entityName}` : ""}${b.resource ? ` (${b.resource})` : ""}`,
    });
  }
  overdue.sort((a, b) => a.sort.localeCompare(b.sort));
  upcoming.sort((a, b) => a.sort.localeCompare(b.sort));
  const rows = [...overdue, ...upcoming];
  const bookingCount = data.bookings.filter((b) => {
    const d = localParts(b.startsAt, tz).date;
    return d >= period.first && d <= period.last;
  }).length;
  const dueCount = upcoming.length - bookingCount;

  // What happened (managers and above).
  const w = data.workspace;
  const facts: Array<[string, string]> = [];
  if (w) {
    if (w.newEntities) facts.push([`New ${terms.entity.plural.toLowerCase()}`, String(w.newEntities)]);
    if (w.newDeals.count) facts.push([`New ${terms.deal.plural.toLowerCase()}`, `${w.newDeals.count} · ${money(w.newDeals.value)}`]);
    if (w.won.count) facts.push(["Won", `${w.won.count} · ${money(w.won.value)}`]);
    if (w.lost) facts.push(["Lost", String(w.lost)]);
    if (w.paid.count) facts.push([`${terms.invoice.plural} paid`, `${w.paid.count} · ${money(w.paid.total)}`]);
    if (w.overdue.count) facts.push([`Overdue ${terms.invoice.plural.toLowerCase()} (now)`, `${w.overdue.count} · ${money(w.overdue.total)}`]);
  }

  const bits = [
    overdue.length ? `${overdue.length} overdue` : null,
    dueCount ? `${plural(dueCount, terms.task)} due ${daily ? "today" : "this week"}` : null,
    bookingCount ? plural(bookingCount, terms.booking) : null,
  ].filter((b): b is string => b !== null);
  const summary = bits.length ? `${bits.join(", ")}.` : `Nothing on your list ${daily ? "today" : "this week"}.`;
  const fallback = facts.length ? (daily ? "yesterday in numbers" : "last week in numbers") : data.unread ? `${data.unread} unread notification${data.unread === 1 ? "" : "s"}` : "all clear";
  const subject = `${daily ? "Today" : "This week"} at ${tenant.name}: ${bits.length ? bits.join(", ") : fallback}`;
  const first = args.recipientName?.trim().split(/\s+/)[0];
  const paragraphs = [summary];
  if (data.unread) paragraphs.push(`You have ${data.unread} unread notification${data.unread === 1 ? "" : "s"}.`);

  const content = renderEmail(subject, {
    eyebrow: `${tenant.name} · ${daily ? longDate(period.first) : `Week of ${shortDate(period.first)}`}`,
    heading: first ? `Good morning, ${first}` : "Good morning",
    paragraphs,
    factsTitle: facts.length ? (daily ? "Yesterday" : "Last 7 days") : undefined,
    facts,
    tableTitle: rows.length ? (daily ? "Your day" : "Your week") : undefined,
    table: rows.length ? { head: ["When", "What"], rows: rows.slice(0, DIGEST_ROWS).map((r) => [r.when, r.what]) } : undefined,
    tableNote: rows.length > DIGEST_ROWS ? `…and ${rows.length - DIGEST_ROWS} more in NicheFlow.` : undefined,
    cta: { label: `Open ${tenant.name}`, url: appLink(`/w/${tenant.slug}`) },
    footer: `You get this ${daily ? "daily" : "weekly"} digest as a member of ${tenant.name}. Change it or turn it off: ${appLink(`/w/${tenant.slug}/notifications`)}`,
  });
  return { empty: rows.length === 0 && facts.length === 0 && data.unread === 0, content, counts: { overdue: overdue.length, due: dueCount, bookings: bookingCount } };
}
