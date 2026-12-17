import type { Prisma } from "@prisma/client";
import {
  bookableDates,
  bookingPageSchema,
  computeSlots,
  MANAGE_TOKEN_RE,
  publicBookingSchema,
  readBookingPage,
  type BookingPageConfig,
  type BookingPageInput,
} from "@/lib/booking-page";
import { encryptSecret, newToken, sha256Hex } from "@/lib/crypto";
import { buildIcs } from "@/lib/ics";
import { appLink, renderEmail } from "@/lib/email";
import { formatDate, formatMoney } from "@/lib/format";
import { localParts, zonedToUtc, addDaysIso } from "@/lib/time";
import type { NicheKey, Terminology } from "@/types/blueprint";
import type { ServiceContext } from "@/types/context";
import { activityRepository } from "@/server/repositories/activity.repository";
import { bookingRepository, type BookingRow } from "@/server/repositories/booking.repository";
import { configRepository } from "@/server/repositories/config.repository";
import { emailRepository } from "@/server/repositories/email.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { memberRepository } from "@/server/repositories/member.repository";
import { publicBookingRepository } from "@/server/repositories/public-booking.repository";
import { settingsRepository } from "@/server/repositories/settings.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import { PlanService } from "./plan.service";
import { AuditService, diff } from "./audit.service";
import { bookingPayload } from "./booking.service";
import { NotFoundError, ValidationError } from "./errors";
import { NotificationService } from "./notification.service";
import { RateLimiter } from "./rate-limit.service";
import { WebhookService } from "./webhook.service";

/** Per IP: page loads of slots, bookings, cancellations. Per email: bookings a day. */
export const PUBLIC_BOOKING_LIMITS = { slotsPerIp: 300, booksPerIp: 10, booksPerEmail: 5, cancelsPerIp: 20 } as const;
const HOUR = 60 * 60_000;

type PublicTenant = NonNullable<Awaited<ReturnType<typeof publicBookingRepository.tenantBySlug>>>;

const terms = (t: { terminology: unknown }) => t.terminology as Terminology;
const scopeOf = (t: { id: string; slug: string; nicheKey: string; terminology: unknown; timezone: string }) => ({
  tenantId: t.id, slug: t.slug, niche: t.nicheKey as NicheKey, terminology: terms(t), membershipId: null, timezone: t.timezone,
});
const whenText = (d: Date, zone: string) => `${formatDate(d, { timezone: zone }, true)} (${zone.replace(/_/g, " ")})`;
const memberName = (m: { user: { name: string | null; email: string } } | null | undefined) => (m ? (m.user.name ?? m.user.email) : null);

/** The live tenant behind a public slug, with its page config — or 404 while the page is off. */
async function openPage(slug: string): Promise<{ tenant: PublicTenant; page: BookingPageConfig }> {
  const tenant = await publicBookingRepository.tenantBySlug(String(slug).slice(0, 64));
  if (!tenant) throw new NotFoundError("Booking page");
  const page = readBookingPage(tenant.settings);
  if (!page.enabled || !page.services.length) throw new NotFoundError("Booking page");
  return { tenant, page };
}

/** Members (of this tenant) who may provide a service; stale ids from the config are dropped. */
async function liveMembers(tenantId: string): Promise<Set<string>> {
  return new Set((await memberRepository.list(tenantId)).map((m) => m.id));
}

async function slotsFor(tenantId: string, page: BookingPageConfig, serviceId: string, date: string, tz: string, now: Date, tx?: Tx) {
  const service = page.services.find((s) => s.id === serviceId);
  if (!service) throw new ValidationError("That service is no longer offered.");
  const members = await liveMembers(tenantId);
  const svc = { ...service, memberIds: service.memberIds.filter((m) => members.has(m)) };
  // Busy blocks for the whole local day, padded by the buffer.
  const pad = page.bufferMinutes * 60_000;
  const from = new Date(zonedToUtc(date, "00:00", tz).getTime() - pad);
  const to = new Date(zonedToUtc(addDaysIso(date, 1), "00:00", tz).getTime() + pad);
  const busy = (await publicBookingRepository.busy(tenantId, from, to, tx)).map((b) => ({ from: b.startsAt, to: b.endsAt, resource: b.resource, assigneeId: b.assigneeId }));
  return { service: svc, slots: computeSlots({ page, service: svc, date, tz, now, busy }) };
}

function confirmationEmail(t: BookingTenant, b: BookingRow, o: { serviceName: string; confirmed: boolean; note: string; manageUrl: string }) {
  const zone = t.timezone;
  const noun = terms(t).booking.singular.toLowerCase();
  const facts: Array<[string, string]> = [["What", o.serviceName], ["When", whenText(b.startsAt, zone)], ["Length", `${Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000)} min`]];
  return renderEmail(o.confirmed ? `Your ${noun} with ${t.name} is confirmed` : `We received your ${noun} request — ${t.name}`, {
    eyebrow: t.name,
    heading: o.confirmed ? `You're booked, ${b.entity.name.split(" ")[0]}` : `Request received, ${b.entity.name.split(" ")[0]}`,
    paragraphs: [
      o.confirmed ? `Your ${noun} is confirmed. We look forward to seeing you.` : `${t.name} will confirm your ${noun} shortly. The time is held for you meanwhile.`,
      ...(o.note ? [o.note] : []),
    ],
    facts,
    cta: { label: `View or cancel`, url: o.manageUrl },
    footer: `You got this email because this address was used to book with ${t.name}. Keep it: the link above is the only way to manage this ${noun} online.`,
  });
}

type BookingTenant = { id: string; slug: string; name: string; timezone: string; nicheKey: string; terminology: unknown; settings: unknown };

/** Owner/admin members, for notifications when nobody is assigned. */
async function admins(tenantId: string) {
  return (await memberRepository.list(tenantId)).filter((m) => m.role === "OWNER" || m.role === "ADMIN").map((m) => m.id);
}

export const PublicBookingService = {
  /** What the public page renders: workspace, services, bookable dates. 404 while the page is off. */
  async page(slug: string, now = new Date()) {
    const { tenant, page } = await openPage(slug);
    const money = { currency: tenant.currency, timezone: tenant.timezone };
    return {
      slug: tenant.slug,
      workspace: tenant.name,
      title: page.title || `Book with ${tenant.name}`,
      intro: page.intro,
      timezone: tenant.timezone,
      requirePhone: page.requirePhone,
      autoConfirm: page.autoConfirm,
      bookingNoun: terms(tenant).booking.singular,
      services: page.services.map((s) => ({
        id: s.id, name: s.name, durationMinutes: s.durationMinutes, description: s.description,
        price: s.price === null ? null : formatMoney(s.price, money, s.price % 1 ? 2 : 0),
      })),
      dates: bookableDates(page, tenant.timezone, now),
      today: localParts(now, tenant.timezone).date,
    };
  },

  /** Free start times for a service on a local date. */
  async slots(slug: string, raw: { serviceId: unknown; date: unknown }, ip: string, now = new Date()) {
    if (!(await RateLimiter.hit(`book-slots:${ip}`, PUBLIC_BOOKING_LIMITS.slotsPerIp, HOUR)).ok) throw new ValidationError("Too many requests. Try again later.");
    const { tenant, page } = await openPage(slug);
    const date = String(raw.date ?? "");
    if (!bookableDates(page, tenant.timezone, now).includes(date)) return [];
    const { slots } = await slotsFor(tenant.id, page, String(raw.serviceId ?? ""), date, tenant.timezone, now);
    return slots.map((s) => s.time);
  },

  /**
   * A client books a slot. Everything happens in one transaction under the tenant's booking lock:
   * the slot is recomputed against fresh busy blocks (a slot taken meanwhile is refused), the
   * record is found by email → phone or created, and the booking is written with a hashed
   * manage token. Then: SYSTEM activity, actor-less audit, `appointment.scheduled` (source
   * booking_page), a `booking.requested` notification, and the client's confirmation email.
   */
  async book(slug: string, raw: unknown, ip: string, now = new Date()) {
    const input = publicBookingSchema.parse(raw);
    if (input.website) throw new ValidationError("Your booking could not be sent. Please try again."); // honeypot
    if (!(await RateLimiter.hit(`book:${ip}`, PUBLIC_BOOKING_LIMITS.booksPerIp, HOUR)).ok) throw new ValidationError("Too many bookings from this network. Try again in an hour.");
    const { tenant, page } = await openPage(slug);
    if (!(await RateLimiter.hit(`book-email:${tenant.id}:${input.email}`, PUBLIC_BOOKING_LIMITS.booksPerEmail, 24 * HOUR)).ok) {
      throw new ValidationError(`You've made several bookings today. Contact ${tenant.name} directly to book more.`);
    }
    if (page.requirePhone && !input.phone) throw new ValidationError("Enter your phone number.");
    const zone = tenant.timezone;
    const t = terms(tenant);
    const token = newToken();

    const result = await withTransaction(async (tx) => {
      // Tenant row lock first, then the booking lock: the same order as BookingService.create.
      // The workspace's monthly allowance is its business, not the client's: say only "contact us".
      if ((await PlanService.room(tx, tenant.id, "bookingsPerMonth", now)).room < 1) {
        throw new ValidationError(`Online booking is unavailable right now. Please contact ${tenant.name} directly.`);
      }
      await bookingRepository.lock(tx, tenant.id);
      const { service, slots } = await slotsFor(tenant.id, page, input.serviceId, input.date, zone, now, tx);
      const slot = slots.find((s) => s.time === input.time);
      if (!slot) throw new ValidationError("Sorry, that time was just taken. Pick another one.");

      // Find the client's record: same email, else same phone on a record with no email; otherwise create one.
      const phones = input.phone ? [input.phone.replace(/[\s()-]/g, "")] : [];
      const matches = await entityRepository.findMatches(tx, tenant.id, [input.email], phones);
      // A phone alone only matches a record without an email: families often share a phone.
      const match = matches.find((m) => m.email?.toLowerCase() === input.email) ?? matches.find((m) => !m.email);
      let entityId: string;
      let created = false;
      if (match) {
        entityId = match.id;
        if (!match.phone && input.phone) await entityRepository.update(tx, tenant.id, match.id, { phone: input.phone });
        if (!match.email) await entityRepository.update(tx, tenant.id, match.id, { email: input.email });
      } else {
        const e = await entityRepository.create(tx, tenant.id, {
          name: input.name, email: input.email, phone: input.phone || null, source: "booking_page", ownerId: slot.assigneeId, tags: ["online-booking"],
        });
        entityId = e.id;
        created = true;
        await AuditService.recordSystem(tx, tenant.id, { action: "create", resourceType: "Entity", resourceId: e.id, changes: { via: "booking_page" } });
      }

      const notes = [`Booked online by ${input.name} · ${input.email}${input.phone ? ` · ${input.phone}` : ""}`, input.note].filter(Boolean).join("\n\n");
      const b = await bookingRepository.create(tx, tenant.id, {
        entityId, assigneeId: slot.assigneeId, resource: service.resource, startsAt: slot.startsAt, endsAt: slot.endsAt,
        title: service.name, status: page.autoConfirm ? "CONFIRMED" : "SCHEDULED", notes, source: "booking_page", manageTokenHash: sha256Hex(token), manageTokenEnc: encryptSecret(token),
      });
      const when = whenText(b.startsAt, zone);
      await activityRepository.create(tx, tenant.id, {
        type: "SYSTEM", entityId: b.entityId, dealId: null, authorId: null,
        body: `${t.booking.singular} booked online: ${b.title} — ${when}${b.resource ? ` · ${b.resource}` : ""}`,
      });
      await AuditService.recordSystem(tx, tenant.id, { action: "create", resourceType: "Booking", resourceId: b.id, changes: { via: "booking_page", service: service.id } });
      await WebhookService.emit(tx, scopeOf(tenant), "appointment.scheduled", { ...bookingPayload(b), source: "booking_page" });

      const recipients = b.assigneeId ? [b.assigneeId] : await admins(tenant.id);
      for (const membershipId of recipients) {
        await NotificationService.notify(tx, {
          tenantId: tenant.id, actorMembershipId: null, membershipId, type: "booking.requested",
          title: `New online ${t.booking.singular.toLowerCase()}: ${b.entity.name} · ${b.title}`,
          body: page.autoConfirm ? `Confirmed automatically.${input.note ? ` “${input.note.slice(0, 300)}”` : ""}` : `Waiting for you to confirm.${input.note ? ` “${input.note.slice(0, 300)}”` : ""}`,
          path: `/w/${tenant.slug}/bookings?week=${localParts(b.startsAt, zone).date}&open=${b.id}`,
          facts: [["When", when], [t.entity.singular, `${b.entity.name}${created ? " (new)" : ""}`], ...(input.phone ? [["Phone", input.phone] as [string, string]] : [])],
          ctaLabel: `Open ${t.booking.singular.toLowerCase()}`,
        });
      }

      const manageUrl = appLink(`/book/${tenant.slug}/manage/${token}`);
      const mail = confirmationEmail(tenant, b, { serviceName: service.name, confirmed: page.autoConfirm, note: page.confirmationNote, manageUrl });
      await emailRepository.enqueue(tx, tenant.id, { kind: "booking.confirmation", to: input.email, ...mail });
      return { b, service };
    });

    return {
      status: result.b.status as "CONFIRMED" | "SCHEDULED",
      service: result.service.name,
      when: whenText(result.b.startsAt, zone),
      email: input.email,
      confirmationNote: page.confirmationNote,
      managePath: `/book/${tenant.slug}/manage/${token}`,
    };
  },

  /** The client's view of their booking from the manage link. null = unknown link. */
  async manage(token: string, now = new Date()) {
    if (!MANAGE_TOKEN_RE.test(token)) return null;
    const b = await publicBookingRepository.findByManageHash(sha256Hex(token));
    if (!b) return null;
    const zone = b.tenant.timezone;
    return {
      workspace: b.tenant.name,
      slug: b.tenant.slug,
      bookingNoun: terms(b.tenant).booking.singular,
      title: b.title,
      when: whenText(b.startsAt, zone),
      durationMinutes: Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000),
      name: b.entity.name,
      status: b.status,
      cancellable: (b.status === "SCHEDULED" || b.status === "CONFIRMED") && b.startsAt > now,
      confirmable: b.status === "SCHEDULED" && b.startsAt > now,
      upcoming: (b.status === "SCHEDULED" || b.status === "CONFIRMED") && b.endsAt > now,
      bookingPageOpen: readBookingPage(b.tenant.settings).enabled,
    };
  },

  /** "Add to calendar": an .ics file for the booking behind a manage link. null = unknown link. */
  async calendar(token: string) {
    if (!MANAGE_TOKEN_RE.test(token)) return null;
    const b = await publicBookingRepository.findByManageHash(sha256Hex(token));
    if (!b) return null;
    const url = appLink(`/book/${b.tenant.slug}/manage/${token}`);
    return {
      slug: b.tenant.slug,
      filename: `${b.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "booking"}.ics`,
      body: buildIcs({
        uid: `${b.id}@nicheflow`,
        start: b.startsAt,
        end: b.endsAt,
        summary: `${b.title} — ${b.tenant.name}`,
        description: `Manage or cancel: ${url}`,
        location: b.tenant.name,
        url,
        status: b.status === "CANCELLED" || b.status === "NO_SHOW" ? "CANCELLED" : b.status === "SCHEDULED" ? "TENTATIVE" : "CONFIRMED",
        sequence: Math.floor(b.updatedAt.getTime() / 1000) % 2_000_000_000,
        stamp: b.updatedAt,
      }),
    };
  },

  /**
   * The client confirms they'll come (SCHEDULED → CONFIRMED), e.g. from a reminder. Activity,
   * actor-less audit, `appointment.updated` (`changes.status`, `source: "client"`), and a
   * `booking.requested` notification to the assignee (else owners/admins).
   */
  async confirm(token: string, ip: string, now = new Date()) {
    if (!MANAGE_TOKEN_RE.test(token)) throw new NotFoundError("Booking");
    if (!(await RateLimiter.hit(`book-manage:${ip}`, PUBLIC_BOOKING_LIMITS.cancelsPerIp, HOUR)).ok) throw new ValidationError("Too many attempts. Try again in an hour.");
    const found = await publicBookingRepository.findByManageHash(sha256Hex(token));
    if (!found) throw new NotFoundError("Booking");
    const tenant = found.tenant;
    const t = terms(tenant);
    const noun = t.booking.singular.toLowerCase();
    if (found.status === "CONFIRMED") return { status: "CONFIRMED" as const };
    if (found.status !== "SCHEDULED") throw new ValidationError(`This ${noun} is ${found.status.toLowerCase().replace("_", "-")} and can't be confirmed.`);
    if (found.startsAt <= now) throw new ValidationError(`This ${noun} has already started.`);
    const zone = tenant.timezone;
    await withTransaction(async (tx) => {
      const after = await bookingRepository.update(tx, tenant.id, found.id, { status: "CONFIRMED" });
      if (!after) throw new NotFoundError("Booking");
      const when = whenText(after.startsAt, zone);
      await activityRepository.create(tx, tenant.id, {
        type: "SYSTEM", entityId: after.entityId, dealId: after.dealId, authorId: null,
        body: `${t.booking.singular} confirmed online by the client: ${after.title} — ${when}`,
      });
      await AuditService.recordSystem(tx, tenant.id, { action: "update", resourceType: "Booking", resourceId: after.id, changes: { status: ["SCHEDULED", "CONFIRMED"], via: "manage_link" } });
      await WebhookService.emit(tx, scopeOf(tenant), "appointment.updated", { ...bookingPayload(after), changes: { status: ["SCHEDULED", "CONFIRMED"] }, source: "client" });
      const recipients = after.assigneeId ? [after.assigneeId] : await admins(tenant.id);
      for (const membershipId of recipients) {
        await NotificationService.notify(tx, {
          tenantId: tenant.id, actorMembershipId: null, membershipId, type: "booking.requested",
          title: `${after.entity.name} confirmed ${after.title}`,
          body: `Confirmed from their link.`,
          path: `/w/${tenant.slug}/bookings?week=${localParts(after.startsAt, zone).date}&open=${after.id}`,
          facts: [["When", when], [t.entity.singular, after.entity.name]],
          ctaLabel: `Open ${noun}`,
        });
      }
    });
    return { status: "CONFIRMED" as const };
  },

  /** The client cancels from the manage link (while active and in the future). */
  async cancel(token: string, raw: { reason?: unknown }, ip: string, now = new Date()) {
    if (!MANAGE_TOKEN_RE.test(token)) throw new NotFoundError("Booking");
    if (!(await RateLimiter.hit(`book-manage:${ip}`, PUBLIC_BOOKING_LIMITS.cancelsPerIp, HOUR)).ok) throw new ValidationError("Too many attempts. Try again in an hour.");
    const reason = String(raw.reason ?? "").trim().slice(0, 500);
    const found = await publicBookingRepository.findByManageHash(sha256Hex(token));
    if (!found) throw new NotFoundError("Booking");
    const tenant = found.tenant;
    const t = terms(tenant);
    const noun = t.booking.singular.toLowerCase();
    if (!(found.status === "SCHEDULED" || found.status === "CONFIRMED")) throw new ValidationError(`This ${noun} is already ${found.status.toLowerCase().replace("_", "-")}.`);
    if (found.startsAt <= now) throw new ValidationError(`This ${noun} has already started. Contact ${tenant.name} directly.`);
    const zone = tenant.timezone;

    await withTransaction(async (tx) => {
      const stamp = `Cancelled online by the client${reason ? `: “${reason}”` : "."}`;
      const after = await bookingRepository.update(tx, tenant.id, found.id, { status: "CANCELLED", notes: [found.notes, stamp].filter(Boolean).join("\n\n") });
      if (!after) throw new NotFoundError("Booking");
      const when = whenText(after.startsAt, zone);
      await activityRepository.create(tx, tenant.id, {
        type: "SYSTEM", entityId: after.entityId, dealId: after.dealId, authorId: null,
        body: `${t.booking.singular} cancelled online by the client: ${after.title} — ${when}${reason ? `\n“${reason}”` : ""}`,
      });
      await AuditService.recordSystem(tx, tenant.id, {
        action: "update", resourceType: "Booking", resourceId: after.id,
        changes: { status: [found.status, "CANCELLED"], via: "booking_page", ...(reason ? { reason } : {}) },
      });
      await WebhookService.emit(tx, scopeOf(tenant), "appointment.cancelled", { ...bookingPayload(after), reason: "client_cancelled", note: reason || null, source: "booking_page" });
      const recipients = after.assigneeId ? [after.assigneeId] : await admins(tenant.id);
      for (const membershipId of recipients) {
        await NotificationService.notify(tx, {
          tenantId: tenant.id, actorMembershipId: null, membershipId, type: "booking.requested",
          title: `${after.entity.name} cancelled ${after.title}`,
          body: reason ? `“${reason.slice(0, 300)}”` : "Cancelled from their link.",
          path: `/w/${tenant.slug}/bookings?week=${localParts(after.startsAt, zone).date}&open=${after.id}`,
          facts: [["When", when], [t.entity.singular, after.entity.name]],
          ctaLabel: `Open ${noun}`,
        });
      }
      if (after.entity.email) {
        const mail = renderEmail(`Your ${noun} with ${tenant.name} is cancelled`, {
          eyebrow: tenant.name,
          heading: `${t.booking.singular} cancelled`,
          paragraphs: [`Your ${noun} on ${when} is cancelled. Nothing else to do.`],
          facts: [["What", after.title], ["When", when]],
          ...(readBookingPage(tenant.settings).enabled ? { cta: { label: "Book another time", url: appLink(`/book/${tenant.slug}`) } } : {}),
        });
        await emailRepository.enqueue(tx, tenant.id, { kind: "booking.cancelled", to: after.entity.email, ...mail });
      }
    });
    return { status: "CANCELLED" as const };
  },
};

/** Settings → Booking page (ADMIN; authorised in the action). */
export const BookingPageService = {
  async get(ctx: ServiceContext) {
    const t = await settingsRepository.general(ctx.tenantId);
    if (!t) throw new NotFoundError("Workspace");
    const members = (await memberRepository.list(ctx.tenantId)).map((m) => ({ id: m.id, name: memberName(m) ?? "", role: m.role }));
    return { config: readBookingPage(t.settings), resources: await configRepository.bookingResources(ctx.tenantId), members, currency: t.currency, timezone: t.timezone };
  },

  async save(ctx: ServiceContext, raw: BookingPageInput) {
    const input = bookingPageSchema.parse(raw);
    const resources = await configRepository.bookingResources(ctx.tenantId);
    const members = await liveMembers(ctx.tenantId);
    for (const s of input.services) {
      if (s.resource && !resources.includes(s.resource)) throw new ValidationError(`“${s.name}” uses an unknown resource “${s.resource}”. Add it in Settings → General first.`);
      if (s.memberIds.some((m) => !members.has(m))) throw new ValidationError(`“${s.name}” lists someone who is not a member of this workspace.`);
    }
    return withTransaction(async (tx) => {
      const before = await settingsRepository.lockTenant(tx, ctx.tenantId);
      if (!before) throw new NotFoundError("Workspace");
      const prev = (before.settings ?? {}) as Record<string, unknown>;
      await settingsRepository.updateTenant(tx, ctx.tenantId, { settings: { ...prev, bookingPage: input } as Prisma.InputJsonValue });
      const old = readBookingPage(prev);
      const changes = diff(old as unknown as Record<string, unknown>, input as unknown as Record<string, unknown>);
      if (Object.keys(changes).length) await AuditService.record(tx, ctx, { action: "settings_change", resourceType: "BookingPage", resourceId: ctx.tenantId, changes });
      return input;
    });
  },
};
