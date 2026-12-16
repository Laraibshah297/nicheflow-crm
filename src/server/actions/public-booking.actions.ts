"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { BookingPageInput } from "@/lib/booking-page";
import type { BookingRemindersInput } from "@/lib/booking-reminders";
import { clientIp } from "@/lib/client-ip";
import type { ActionResult } from "@/lib/utils";
import { BookingReminderService } from "@/server/services/booking-reminder.service";
import { BookingPageService, PublicBookingService } from "@/server/services/public-booking.service";
import { kickDispatchers } from "./_dispatch";
import { toActionError } from "./_result";
import { settingsAction } from "./_settings";

/*
 * Public booking page (no session). The slug picks the workspace, the manage token is the only
 * credential for a booking; every call is rate limited per IP in the service.
 */

export async function bookingSlotsAction(slug: string, input: { serviceId: string; date: string }): Promise<ActionResult<string[]>> {
  try {
    return { ok: true, data: await PublicBookingService.slots(String(slug), input ?? {}, clientIp(await headers())) };
  } catch (e) {
    return toActionError(e);
  }
}

export async function createPublicBookingAction(slug: string, input: unknown): Promise<ActionResult<Awaited<ReturnType<typeof PublicBookingService.book>>>> {
  try {
    const data = await PublicBookingService.book(String(slug), input, clientIp(await headers()));
    kickDispatchers();
    return { ok: true, data };
  } catch (e) {
    return toActionError(e);
  }
}

export async function cancelPublicBookingAction(token: string, input: { reason?: string }): Promise<ActionResult<{ status: "CANCELLED" }>> {
  try {
    const data = await PublicBookingService.cancel(String(token), input ?? {}, clientIp(await headers()));
    kickDispatchers();
    revalidatePath(`/book`, "layout");
    return { ok: true, data };
  } catch (e) {
    return toActionError(e);
  }
}

export async function confirmPublicBookingAction(token: string): Promise<ActionResult<{ status: "CONFIRMED" }>> {
  try {
    const data = await PublicBookingService.confirm(String(token), clientIp(await headers()));
    kickDispatchers();
    return { ok: true, data };
  } catch (e) {
    return toActionError(e);
  }
}

/** Settings → Booking page → Reminders (ADMIN). */
export async function saveBookingRemindersAction(slug: string, input: BookingRemindersInput) {
  return settingsAction(slug, "settings.general", async (ctx) => {
    await BookingReminderService.save(ctx, input);
    return null;
  });
}

/** Settings → Booking page (ADMIN). */
export async function saveBookingPageAction(slug: string, input: BookingPageInput) {
  return settingsAction(slug, "settings.general", async (ctx) => {
    await BookingPageService.save(ctx, input);
    return null;
  });
}
