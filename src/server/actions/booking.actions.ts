"use server";

import type { BookingInput } from "@/lib/validation/bookings";
import { BookingService } from "@/server/services/booking.service";
import { recordAction } from "./_records";

export async function createBookingAction(slug: string, input: BookingInput) {
  return recordAction(slug, async (ctx) => ({ id: (await BookingService.create(ctx, input)).id }));
}

export async function updateBookingAction(slug: string, id: string, input: BookingInput) {
  return recordAction(slug, async (ctx) => ({ id: (await BookingService.update(ctx, String(id), input)).id }));
}

export async function setBookingStatusAction(slug: string, id: string, status: string) {
  return recordAction(slug, async (ctx) => ({ status: (await BookingService.setStatus(ctx, { id: String(id), status })).status }));
}

export async function deleteBookingAction(slug: string, id: string) {
  return recordAction(slug, async (ctx) => {
    await BookingService.remove(ctx, String(id));
    return null;
  });
}
