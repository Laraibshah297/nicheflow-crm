import { z } from "zod";
import { buildCustomDataSchema, type FieldDefinitionLike } from "@/lib/custom-fields";
import { isIsoDate } from "@/lib/time";

export const BOOKING_STATUSES = ["SCHEDULED", "CONFIRMED", "COMPLETED", "NO_SHOW", "CANCELLED"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
/** Statuses that hold a slot (count for conflicts). */
export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = ["SCHEDULED", "CONFIRMED", "COMPLETED"];

const optionalId = z.union([z.string().min(1).max(40), z.literal("")]).optional();

/**
 * Times are wall-clock in the workspace time zone: `date` "YYYY-MM-DD" + `startTime` "HH:MM" +
 * duration. The service converts to UTC instants.
 */
export const bookingCoreSchema = z.object({
  entityId: z.string().min(1, "Choose a record").max(40),
  dealId: optionalId,
  title: z.string().trim().min(1, "Title is required").max(200),
  date: z.string().refine(isIsoDate, "Pick a date"),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a start time"),
  durationMinutes: z.coerce.number().int("Whole minutes").min(5, "At least 5 minutes").max(720, "At most 12 hours"),
  resource: z.string().trim().max(60).optional().or(z.literal("")),
  assigneeId: optionalId,
  status: z.enum(BOOKING_STATUSES).default("SCHEDULED"),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
});

export const bookingInputSchema = bookingCoreSchema.extend({ customData: z.record(z.string(), z.unknown()).default({}) });
export type BookingInput = z.input<typeof bookingInputSchema>;

export function buildBookingFormSchema(defs: FieldDefinitionLike[]) {
  return bookingCoreSchema.extend({ customData: z.preprocess((v) => v ?? {}, buildCustomDataSchema(defs)) });
}

export const bookingStatusSchema = z.object({ id: z.string().min(1).max(40), status: z.enum(BOOKING_STATUSES) });

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  SCHEDULED: "Scheduled",
  CONFIRMED: "Confirmed",
  COMPLETED: "Completed",
  NO_SHOW: "No-show",
  CANCELLED: "Cancelled",
};
