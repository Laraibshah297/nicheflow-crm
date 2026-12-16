import { z } from "zod";
import { addDaysIso, localParts, zonedToUtc } from "@/lib/time";

/**
 * Public booking page (docs/02 §6g). Config lives in `Tenant.settings.bookingPage`; this module
 * is pure and client-safe: the schema, defaults, and the slot engine used by the server (the
 * browser only ever sees computed slots).
 */

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, "0");
const fromMin = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

export const SERVICE_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const bookingServiceSchema = z.object({
  id: z.string().regex(SERVICE_ID_RE, "Invalid service id"),
  name: z.string().trim().min(1, "Name the service").max(80),
  durationMinutes: z.coerce.number().int().min(5, "At least 5 minutes").max(480, "At most 8 hours").refine((n) => n % 5 === 0, "Use steps of 5 minutes"),
  description: z.string().trim().max(300).default(""),
  /** Shown only; nothing is charged. null = no price shown. */
  price: z.coerce.number().min(0).max(999_999_999).nullable().default(null),
  /** A booking resource (Settings → General) the service occupies, e.g. "Chair 1". */
  resource: z.string().trim().max(60).nullable().default(null),
  /** Members who provide it; a slot needs one of them free. Empty = unassigned. */
  memberIds: z.array(z.string().min(1).max(40)).max(20).default([]),
});
export type BookingServiceConfig = z.output<typeof bookingServiceSchema>;

const daySchema = z
  .object({ open: z.boolean(), start: z.string().regex(HHMM, "Use HH:MM"), end: z.string().regex(HHMM, "Use HH:MM") })
  .refine((d) => !d.open || toMin(d.start) < toMin(d.end), { message: "Closing time must be after opening time", path: ["end"] });

export const bookingPageSchema = z
  .object({
    enabled: z.boolean().default(false),
    title: z.string().trim().max(80).default(""),
    intro: z.string().trim().max(1000).default(""),
    services: z.array(bookingServiceSchema).max(20).default([]),
    /** Index 0 = Monday … 6 = Sunday, in the workspace time zone. */
    hours: z.array(daySchema).length(7),
    slotStepMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(30),
    minNoticeHours: z.coerce.number().int().min(0).max(168).default(2),
    maxDaysAhead: z.coerce.number().int().min(1).max(90).default(30),
    bufferMinutes: z.coerce.number().int().min(0).max(120).default(0),
    /** true → bookings arrive CONFIRMED; false → SCHEDULED, for the team to confirm. */
    autoConfirm: z.boolean().default(false),
    requirePhone: z.boolean().default(true),
    confirmationNote: z.string().trim().max(500).default(""),
  })
  .superRefine((p, ctx) => {
    if (p.enabled && p.services.length === 0) ctx.addIssue({ code: "custom", path: ["services"], message: "Add at least one service before turning the page on." });
    if (p.enabled && !p.hours.some((d) => d.open)) ctx.addIssue({ code: "custom", path: ["hours"], message: "Open on at least one day." });
    const ids = p.services.map((s) => s.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["services"], message: "Two services share an id." });
  });
export type BookingPageConfig = z.output<typeof bookingPageSchema>;
export type BookingPageInput = z.input<typeof bookingPageSchema>;

export function defaultBookingPage(): BookingPageConfig {
  return {
    enabled: false,
    title: "",
    intro: "",
    services: [],
    hours: WEEKDAYS.map((_, i) => ({ open: i < 5, start: "09:00", end: "17:00" })),
    slotStepMinutes: 30,
    minNoticeHours: 2,
    maxDaysAhead: 30,
    bufferMinutes: 0,
    autoConfirm: false,
    requirePhone: true,
    confirmationNote: "",
  };
}

/** Stored config → valid config (anything broken falls back to defaults, and the page stays off). */
export function readBookingPage(settings: unknown): BookingPageConfig {
  const raw = settings && typeof settings === "object" ? (settings as { bookingPage?: unknown }).bookingPage : undefined;
  if (!raw) return defaultBookingPage();
  const r = bookingPageSchema.safeParse(raw);
  return r.success ? r.data : { ...defaultBookingPage(), enabled: false };
}

/** A url-safe id from a service name, unique among `taken`. */
export function serviceIdFrom(name: string, taken: string[]): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "service";
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}-${i}`;
  return id;
}

export type BusyBlock = { from: Date; to: Date; resource: string | null; assigneeId: string | null };
export type Slot = { time: string; startsAt: Date; endsAt: Date; assigneeId: string | null };

/** The dates a client may pick: today … today + maxDaysAhead, open weekdays only. */
export function bookableDates(page: BookingPageConfig, tz: string, now: Date): string[] {
  const today = localParts(now, tz).date;
  const out: string[] = [];
  for (let i = 0; i <= page.maxDaysAhead; i++) {
    const d = addDaysIso(today, i);
    const wd = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
    if (page.hours[wd]?.open) out.push(d);
  }
  return out;
}

/**
 * Free slots for one service on one local date. A slot must fit inside opening hours, start at
 * least `minNoticeHours` from now, and not overlap (± buffer) a busy block on the service's
 * resource; when the service has members, one of them must also be free (the one with the fewest
 * bookings that day is picked, ties by list order). A service with neither resource nor members
 * books against the whole calendar: any busy block takes the slot.
 */
export function computeSlots(args: {
  page: BookingPageConfig;
  service: BookingServiceConfig;
  date: string;
  tz: string;
  now: Date;
  busy: BusyBlock[];
}): Slot[] {
  const { page, service, date, tz, now, busy } = args;
  if (!bookableDates(page, tz, now).includes(date)) return [];
  const wd = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const day = page.hours[wd];
  if (!day?.open) return [];
  const earliest = now.getTime() + page.minNoticeHours * 3_600_000;
  const buffer = page.bufferMinutes * 60_000;
  const overlaps = (b: BusyBlock, s: number, e: number) => b.from.getTime() - buffer < e && b.to.getTime() + buffer > s;
  const dayLoad = (m: string) => busy.filter((b) => b.assigneeId === m && localParts(b.from, tz).date === date).length;
  const members = [...service.memberIds].sort((a, b) => dayLoad(a) - dayLoad(b) || service.memberIds.indexOf(a) - service.memberIds.indexOf(b));

  const out: Slot[] = [];
  for (let m = toMin(day.start); m + service.durationMinutes <= toMin(day.end); m += page.slotStepMinutes) {
    const time = fromMin(m);
    const startsAt = zonedToUtc(date, time, tz);
    const s = startsAt.getTime();
    const e = s + service.durationMinutes * 60_000;
    if (s < earliest) continue;
    // A DST gap can map two wall times to one instant; keep the first.
    if (out.some((o) => o.startsAt.getTime() === s)) continue;
    const clashing = busy.filter((b) => overlaps(b, s, e));
    if (service.resource && clashing.some((b) => b.resource === service.resource)) continue;
    let assigneeId: string | null = null;
    if (members.length) {
      assigneeId = members.find((mid) => !clashing.some((b) => b.assigneeId === mid)) ?? null;
      if (!assigneeId) continue;
    } else if (!service.resource && clashing.length) continue;
    out.push({ time, startsAt, endsAt: new Date(e), assigneeId });
  }
  return out;
}

/** What a client submits. `website` is a honeypot: people never see it, bots fill it in. */
export const publicBookingSchema = z.object({
  serviceId: z.string().regex(SERVICE_ID_RE, "Choose a service"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date"),
  time: z.string().regex(HHMM, "Choose a time"),
  name: z.string().trim().min(2, "Enter your name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(254),
  phone: z.string().trim().max(30).regex(/^[+\d][\d\s()-]{5,}$/, "Enter a valid phone number").or(z.literal("")).default(""),
  note: z.string().trim().max(1000).default(""),
  website: z.string().max(200).default(""),
});
export type PublicBookingInput = z.input<typeof publicBookingSchema>;

export const MANAGE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
