import { plansWith } from "@/config/plans";
import type { Prisma } from "@prisma/client";
import { bookingRemindersSchema, leadTime, readBookingReminders, type BookingRemindersInput } from "@/lib/booking-reminders";
import { decryptSecret, encryptSecret, newToken, sha256Hex } from "@/lib/crypto";
import { appLink, isEmailAddress, renderEmail } from "@/lib/email";
import { formatDate } from "@/lib/format";
import type { NicheKey, Terminology } from "@/types/blueprint";
import type { ServiceContext } from "@/types/context";
import { activityRepository } from "@/server/repositories/activity.repository";
import { bookingReminderRepository } from "@/server/repositories/booking-reminder.repository";
import { emailRepository } from "@/server/repositories/email.repository";
import { settingsRepository } from "@/server/repositories/settings.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import { AuditService, diff } from "./audit.service";
import { bookingPayload } from "./booking.service";
import { NotFoundError } from "./errors";
import { enqueueEvent } from "./webhook-outbox";

type ReminderBooking = Awaited<ReturnType<typeof bookingReminderRepository.loadMany>>[number];

/**
 * The client's manage link for a booking: the stored token when there is one (so every email
 * carries the same link), otherwise a new one is minted and stored (hash + encrypted copy).
 */
export async function ensureManagePath(tx: Tx, b: { id: string; tenantId: string; manageTokenEnc: string | null }, slug: string): Promise<string> {
  let token: string | null = null;
  if (b.manageTokenEnc) {
    try {
      token = decryptSecret(b.manageTokenEnc);
    } catch {
      token = null; // key rotated: mint a new link
    }
  }
  if (!token) {
    token = newToken();
    await bookingReminderRepository.setManageToken(tx, b.tenantId, b.id, sha256Hex(token), encryptSecret(token));
  }
  return `/book/${slug}/manage/${token}`;
}

export function reminderEmail(
  b: Pick<ReminderBooking, "title" | "startsAt" | "endsAt" | "status" | "resource"> & { entity: { name: string } },
  o: { workspace: string; timezone: string; terms: Terminology; hoursBefore: number; note: string; manageUrl: string },
) {
  const noun = o.terms.booking.singular.toLowerCase();
  const when = `${formatDate(b.startsAt, { timezone: o.timezone }, true)} (${o.timezone.replace(/_/g, " ")})`;
  const first = b.entity.name.split(" ")[0] || b.entity.name;
  const needsConfirm = b.status === "SCHEDULED";
  return renderEmail(`Reminder: your ${noun} with ${o.workspace} — ${formatDate(b.startsAt, { timezone: o.timezone }, true)}`, {
    eyebrow: o.workspace,
    heading: `See you soon, ${first}`,
    paragraphs: [
      `This is a reminder of your ${noun} in about ${leadTime(o.hoursBefore)}.`,
      needsConfirm ? `Please confirm you can make it, or cancel if you can't, so the time can go to someone else.` : `Can't make it? Please cancel so the time can go to someone else.`,
      ...(o.note ? [o.note] : []),
      `The button below also lets you add it to your calendar.`,
    ],
    facts: [["What", b.title], ["When", when], ["Length", `${Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000)} min`]],
    cta: { label: needsConfirm ? "Confirm or cancel" : "View or cancel", url: o.manageUrl },
    footer: `You got this reminder because you have an upcoming ${noun} with ${o.workspace}.`,
  });
}

/**
 * Client reminders (docs/02 §6h). `runDue` runs from the every-minute cron: claims due bookings
 * (stamping `reminderSentAt` in the same transaction), emails the client when the record has an
 * email, writes a SYSTEM activity, and queues `appointment.reminder_due` for webhooks either way
 * — so n8n can send WhatsApp/SMS for clients without an email. Webhooks only (like `task.due`).
 */
export const BookingReminderService = {
  async runDue(now = new Date(), opts: { batch?: number; tenantIds?: string[] } = {}) {
    const batch = opts.batch ?? 100;
    let reminded = 0;
    let emailed = 0;
    for (let i = 0; i < 10; i++) {
      const n = await withTransaction(async (tx) => {
        const claimed = await bookingReminderRepository.claimDue(tx, now, batch, plansWith("bookingReminders"), opts.tenantIds);
        if (!claimed.length) return 0;
        const hours = new Map(claimed.map((c) => [c.id, Number(c.hours)]));
        for (const b of await bookingReminderRepository.loadMany(tx, claimed.map((c) => c.id))) {
          const t = b.tenant;
          const terms = t.terminology as unknown as Terminology;
          const config = readBookingReminders(t.settings);
          const hoursBefore = hours.get(b.id) ?? config.hoursBefore;
          const managePath = await ensureManagePath(tx, b, t.slug);
          const manageUrl = appLink(managePath);
          const to = b.entity.email?.trim() ?? "";
          const canEmail = isEmailAddress(to);
          if (canEmail) {
            const mail = reminderEmail(b, { workspace: t.name, timezone: t.timezone, terms, hoursBefore, note: config.note, manageUrl });
            await emailRepository.enqueue(tx, t.id, { kind: "booking.reminder", to, ...mail });
            await activityRepository.create(tx, t.id, {
              type: "SYSTEM", entityId: b.entityId, dealId: b.dealId, authorId: null,
              body: `${terms.booking.singular} reminder emailed to ${to}: ${b.title} — ${formatDate(b.startsAt, { timezone: t.timezone }, true)}`,
            });
            emailed++;
          }
          const scope = { tenantId: t.id, slug: t.slug, niche: t.nicheKey as NicheKey, terminology: terms };
          await enqueueEvent(tx, scope, "appointment.reminder_due", {
            ...bookingPayload(b),
            reminder: { hoursBefore, emailed: canEmail, manageUrl },
          });
        }
        return claimed.length;
      });
      reminded += n;
      if (n < batch) break;
    }
    return { reminded, emailed };
  },

  async get(ctx: ServiceContext) {
    const t = await settingsRepository.general(ctx.tenantId);
    if (!t) throw new NotFoundError("Workspace");
    return readBookingReminders(t.settings);
  },

  /** Settings → Booking page → Reminders (ADMIN; authorised in the action). */
  async save(ctx: ServiceContext, raw: BookingRemindersInput) {
    const input = bookingRemindersSchema.parse(raw);
    return withTransaction(async (tx) => {
      const before = await settingsRepository.lockTenant(tx, ctx.tenantId);
      if (!before) throw new NotFoundError("Workspace");
      const prev = (before.settings ?? {}) as Record<string, unknown>;
      await settingsRepository.updateTenant(tx, ctx.tenantId, { settings: { ...prev, bookingReminders: input } as Prisma.InputJsonValue });
      const changes = diff(readBookingReminders(prev) as unknown as Record<string, unknown>, input as unknown as Record<string, unknown>);
      if (Object.keys(changes).length) await AuditService.record(tx, ctx, { action: "settings_change", resourceType: "BookingReminders", resourceId: ctx.tenantId, changes });
      return input;
    });
  },
};
