import { z } from "zod";
import { coerceValue, IMPORT_CHUNK, IMPORT_MAX_ROWS, parseDate, parseNumber, type DateFormat, type ImportField } from "@/lib/import";

/**
 * CSV import of bookings (docs/02 §6l). Pure and shared like `lib/deal-import.ts`: the browser
 * guesses the mapping and previews; the server re-runs everything per chunk. Dates and times are
 * wall-clock times in the workspace time zone.
 */

export const BOOKING_TARGETS = ["title", "date", "start_time", "end_time", "duration", "status", "assignee", "resource", "notes", "record_name", "record_email", "record_phone"] as const;
export type BookingTarget = (typeof BOOKING_TARGETS)[number];
export type BookingImportTarget = "" | BookingTarget | `custom.${string}`;
export const BOOKING_RECORD_TARGETS: BookingTarget[] = ["record_name", "record_email", "record_phone"];

export const BOOKING_STATUSES = ["SCHEDULED", "CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"] as const;
export type ImportBookingStatus = (typeof BOOKING_STATUSES)[number];

/** Default length when the file has neither an end time nor a duration. */
export const DEFAULT_DURATION = 30;
export const MAX_DURATION = 24 * 60;

export function bookingTargetLabel(t: BookingTarget, words: { booking: string; entity: string }): string {
  switch (t) {
    case "title": return `${words.booking} title`;
    case "date": return "Date (or date and time)";
    case "start_time": return "Start time";
    case "end_time": return "End time";
    case "duration": return "Duration (minutes)";
    case "status": return "Status";
    case "assignee": return "With (member email)";
    case "resource": return "Resource (room, chair, bay)";
    case "notes": return "Notes";
    case "record_name": return `${words.entity} name`;
    case "record_email": return `${words.entity} email`;
    case "record_phone": return `${words.entity} phone`;
  }
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

const SYNONYMS: Record<BookingTarget, string[]> = {
  title: ["title", "subject", "service", "servicename", "type", "appointmenttype", "treatment", "reason", "eventname", "summary"],
  date: ["date", "day", "startdate", "appointmentdate", "bookingdate", "when", "datetime", "start", "startdatetime", "starts", "startsat"],
  start_time: ["time", "starttime", "from", "begins", "appointmenttime", "bookingtime"],
  end_time: ["endtime", "end", "to", "until", "ends", "endsat", "finish", "finishtime"],
  duration: ["duration", "length", "minutes", "mins", "durationminutes", "durationmins"],
  status: ["status", "state", "appointmentstatus", "bookingstatus", "outcome"],
  assignee: ["assignee", "assignedto", "staff", "staffemail", "provider", "practitioner", "doctor", "dentist", "with", "owner", "mechanic", "lawyer", "agent"],
  resource: ["resource", "room", "chair", "bay", "location", "lift", "office"],
  notes: ["notes", "note", "comments", "comment", "description", "details", "remarks"],
  record_name: ["name", "client", "clientname", "customer", "customername", "contact", "contactname", "patient", "patientname", "fullname"],
  record_email: ["email", "emailaddress", "clientemail", "customeremail", "contactemail", "patientemail", "mail"],
  record_phone: ["phone", "phonenumber", "mobile", "cell", "telephone", "tel", "whatsapp", "clientphone", "patientphone"],
};

export function guessBookingMapping(headers: string[], fields: ImportField[], words: { booking: string[]; entity: string[] } = { booking: [], entity: [] }): BookingImportTarget[] {
  const used = new Set<string>();
  const bW = words.booking.map(norm).filter(Boolean);
  const eW = words.entity.map(norm).filter(Boolean);
  const syn = (t: BookingTarget): string[] => {
    switch (t) {
      case "title": return [...SYNONYMS.title, ...bW, ...bW.flatMap((w) => [`${w}title`, `${w}type`])];
      case "date": return [...SYNONYMS.date, ...bW.flatMap((w) => [`${w}date`, `${w}start`])];
      case "start_time": return [...SYNONYMS.start_time, ...bW.map((w) => `${w}time`)];
      case "record_name": return [...SYNONYMS.record_name, ...eW, ...eW.map((w) => `${w}name`)];
      case "record_email": return [...SYNONYMS.record_email, ...eW.map((w) => `${w}email`)];
      case "record_phone": return [...SYNONYMS.record_phone, ...eW.map((w) => `${w}phone`)];
      default: return SYNONYMS[t];
    }
  };
  return headers.map((h) => {
    const n = norm(h);
    if (!n) return "";
    const custom = fields.find((f) => !used.has(`custom.${f.key}`) && (norm(f.key) === n || norm(f.label) === n));
    if (custom) {
      used.add(`custom.${custom.key}`);
      return `custom.${custom.key}` as const;
    }
    for (const t of BOOKING_TARGETS) {
      if (!used.has(t) && syn(t).includes(n)) {
        used.add(t);
        return t;
      }
    }
    return "";
  });
}

export function bookingMappingProblems(mapping: BookingImportTarget[], fields: ImportField[], words: { booking: string; entity: string }): string[] {
  const problems: string[] = [];
  const set = mapping.filter(Boolean);
  if (!set.some((t) => BOOKING_RECORD_TARGETS.includes(t as BookingTarget))) {
    problems.push(`Choose the column that says who each ${words.booking.toLowerCase()} is for (${words.entity.toLowerCase()} name, email or phone).`);
  }
  if (!set.includes("date")) problems.push("Choose the column that holds the date.");
  if (set.includes("end_time") && set.includes("duration")) problems.push("Map either an end time or a duration, not both.");
  const dupes = set.filter((t, i) => set.indexOf(t) !== i);
  for (const d of new Set(dupes)) {
    const label = d.startsWith("custom.") ? (fields.find((f) => `custom.${f.key}` === d)?.label ?? d) : bookingTargetLabel(d as BookingTarget, words);
    problems.push(`Two columns are mapped to ${label}.`);
  }
  for (const f of fields) if (f.required && !set.includes(`custom.${f.key}`)) problems.push(`${f.label} is required: map a column to it.`);
  return problems;
}

/** "14:30", "2:30 pm", "2pm", "14.30", "1430", "14:30:00" → minutes after midnight. */
export function parseTime(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "");
  const m = s.match(/^(\d{1,2})(?:[:.h]?(\d{2}))?(?::(\d{2}))?(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ampm = m[4];
  if (min > 59) return null;
  if (ampm) {
    if (h < 1 || h > 12) return null;
    if (h === 12) h = 0;
    if (ampm.startsWith("p")) h += 12;
  } else if (h > 23) return null;
  return h * 60 + min;
}

/** "90", "90 min", "1h", "1.5 h", "1:30", "1h30" → minutes. */
export function parseDuration(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  const hm = s.match(/^(\d{1,2}):(\d{2})$/) ?? s.match(/^(\d{1,2})h(\d{1,2})(?:m|min)?$/);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const h = s.match(/^(\d+(?:[.,]\d+)?)(?:h|hr|hrs|hour|hours)$/);
  if (h) return Math.round(Number(h[1]?.replace(",", ".")) * 60);
  const m = s.match(/^(\d+)(?:m|min|mins|minute|minutes)?$/);
  return m ? Number(m[1]) : null;
}

const STATUS_WORDS: Record<ImportBookingStatus, string[]> = {
  SCHEDULED: ["scheduled", "booked", "pending", "requested", "new", "open", "tentative", "upcoming", "planned"],
  CONFIRMED: ["confirmed", "accepted", "approved"],
  COMPLETED: ["completed", "complete", "done", "attended", "finished", "showed", "arrived", "checkedout", "fulfilled", "closed"],
  CANCELLED: ["cancelled", "canceled", "cancel", "void", "deleted", "rescheduled"],
  NO_SHOW: ["noshow", "missed", "dna", "didnotattend", "absent", "failed"],
};

/** Empty → SCHEDULED. Unknown words → null (row error). */
export function parseStatus(raw: string): ImportBookingStatus | null {
  const n = norm(raw);
  if (!n) return "SCHEDULED";
  for (const s of BOOKING_STATUSES) if (norm(s) === n || STATUS_WORDS[s].includes(n)) return s;
  return null;
}

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export type MappedBookingRow = {
  title: string;
  /** YYYY-MM-DD and HH:MM, wall clock in the workspace zone. */
  date: string | null;
  time: string | null;
  durationMinutes: number;
  status: ImportBookingStatus;
  assignee: string;
  resource: string;
  notes: string;
  record: { name: string; email: string; phone: string };
  customData: Record<string, unknown>;
  errors: string[];
};

/**
 * One row → booking values. The date cell may carry the time too ("2027-01-31 14:30",
 * "31/01/2027 2:30 pm"); a separate start-time column wins. The title falls back to the
 * workspace's word for a booking ("Appointment").
 */
export function mapBookingRow(row: string[], mapping: BookingImportTarget[], fields: ImportField[], fmt: DateFormat, defaultTitle: string): MappedBookingRow {
  const out: MappedBookingRow = { title: "", date: null, time: null, durationMinutes: DEFAULT_DURATION, status: "SCHEDULED", assignee: "", resource: "", notes: "", record: { name: "", email: "", phone: "" }, customData: {}, errors: [] };
  let start: number | null = null;
  let end: number | null = null;
  let duration: number | null = null;
  mapping.forEach((target, i) => {
    const cell = (row[i] ?? "").trim();
    if (!target) return;
    if (target.startsWith("custom.")) {
      const f = fields.find((x) => x.key === target.slice(7));
      if (!f) return;
      const r = coerceValue(f, cell, fmt);
      if ("error" in r) out.errors.push(r.error);
      else out.customData[f.key] = r.value;
      return;
    }
    switch (target as BookingTarget) {
      case "title": out.title = cell; break;
      case "date": {
        if (!cell) { out.errors.push("Date is missing"); break; }
        // Split "date time": the date part first, the rest (if any) is a time.
        const m = cell.match(/^([^T\s]+)(?:[T\s]+(.+))?$/);
        const datePart = m?.[1] ?? cell;
        const timePart = m?.[2]?.replace(/(Z|[+-]\d{2}:?\d{2})$/, "").trim();
        const iso = parseDate(datePart, fmt);
        if (!iso) { out.errors.push(`Date: "${cell}" is not a date`); break; }
        out.date = iso;
        if (timePart && start === null) {
          const t = parseTime(timePart);
          if (t === null) out.errors.push(`Date: "${cell}" has a time we can't read`);
          else start = t;
        }
        break;
      }
      case "start_time": {
        if (!cell) break;
        const t = parseTime(cell);
        if (t === null) out.errors.push(`Start time: "${cell}" is not a time`);
        else start = t;
        break;
      }
      case "end_time": {
        if (!cell) break;
        const t = parseTime(cell.replace(/^.*[T\s](?=\d{1,2}[:.])/, ""));
        if (t === null) out.errors.push(`End time: "${cell}" is not a time`);
        else end = t;
        break;
      }
      case "duration": {
        if (!cell) break;
        const d = parseDuration(cell) ?? parseNumber(cell);
        if (d === null) out.errors.push(`Duration: "${cell}" is not a number of minutes`);
        else duration = Math.round(d);
        break;
      }
      case "status": {
        const s = parseStatus(cell);
        if (!s) out.errors.push(`Status: "${cell}" isn't one we know (scheduled, confirmed, completed, cancelled, no-show)`);
        else out.status = s;
        break;
      }
      case "assignee": out.assignee = cell.toLowerCase(); break;
      case "resource": out.resource = cell; break;
      case "notes": out.notes = cell.slice(0, 5000); break;
      case "record_name": out.record.name = cell; break;
      case "record_email": out.record.email = cell.toLowerCase(); break;
      case "record_phone": out.record.phone = cell; break;
    }
  });
  if (out.date && start === null) out.errors.push("Start time is missing (add a time column, or a time after the date)");
  if (start !== null) {
    out.time = hhmm(start);
    if (end !== null) {
      if (end <= start) out.errors.push("End time is not after the start time");
      else out.durationMinutes = end - start;
    } else if (duration !== null) {
      out.durationMinutes = duration;
    }
  }
  if (out.durationMinutes < 5 || out.durationMinutes > MAX_DURATION) out.errors.push("Duration must be between 5 minutes and 24 hours");
  if (!out.title) out.title = defaultTitle;
  if (out.title.length > 200) out.errors.push("Title is longer than 200 characters");
  if (!out.record.name && !out.record.email && !out.record.phone) out.errors.push("No name, email or phone to find the record by");
  for (const f of fields) {
    const v = out.customData[f.key];
    if (f.required && (v === null || v === undefined || (Array.isArray(v) && v.length === 0))) out.errors.push(`${f.label} is required`);
  }
  return out;
}

export const bookingImportChunkSchema = z.object({
  mapping: z.array(z.string().max(80)).min(1).max(100),
  rows: z.array(z.array(z.string().max(10_000)).max(100)).min(1).max(IMPORT_CHUNK),
  firstRow: z.number().int().min(2).max(IMPORT_MAX_ROWS + 1),
  mode: z.enum(["skip", "update", "create"]).default("skip"),
  dateFormat: z.enum(["ymd", "dmy", "mdy"]).default("ymd"),
  createRecords: z.boolean().default(true),
  tag: z.string().trim().max(40).optional().or(z.literal("")),
  dryRun: z.boolean().default(true),
});
export type BookingImportChunkInput = z.input<typeof bookingImportChunkSchema>;
