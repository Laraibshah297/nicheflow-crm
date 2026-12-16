/** Public booking page: settings, slots, booking, manage link, cancel. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultBookingPage, type BookingPageInput } from "@/lib/booking-page";
import { prisma } from "@/lib/prisma";
import { NotFoundError } from "@/server/services/errors";
import { BookingPageService, PUBLIC_BOOKING_LIMITS, PublicBookingService } from "@/server/services/public-booking.service";
import { __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p12${Date.now().toString(36)}`;
const ip = (n: string) => `10.${suffix}.${n}`;
let ipN = 0;
const freshIp = () => ip(String(++ipN));

run("Phase 12 public booking (db)", () => {
  let owner: ServiceContext;
  let admin: ServiceContext;
  let otherMember: string;
  const tenants: string[] = [];

  const config = (o: Partial<BookingPageInput> = {}): BookingPageInput => ({
    ...defaultBookingPage(),
    enabled: true,
    minNoticeHours: 0,
    hours: defaultBookingPage().hours.map(() => ({ open: true, start: "08:00", end: "18:00" })),
    services: [
      { id: "check-up", name: "Check-up", durationMinutes: 30, description: "", price: 2500, resource: "Chair 1", memberIds: [admin.membershipId] },
      { id: "cleaning", name: "Cleaning", durationMinutes: 45, description: "", price: null, resource: "Hygienist Room", memberIds: [] },
    ],
    ...o,
  });

  /** A bookable date a few days out and its first free time for a service. */
  async function slot(serviceId = "check-up", offset = 2) {
    const page = await PublicBookingService.page(owner.slug);
    const date = page.dates[offset];
    const times = await PublicBookingService.slots(owner.slug, { serviceId, date }, freshIp());
    return { date, time: times[0], times };
  }
  const client = (o: Record<string, string> = {}) => ({ name: "Ayesha Khan", email: `ayesha@${suffix}.test`, phone: "+92 300 1234567", note: "First visit", ...o });

  beforeAll(async () => {
    __setRateLimitStore(null);
    const o = await prisma.user.create({ data: { email: `o@${suffix}.test`, name: "Olivia Owner" } });
    const a = await prisma.user.create({ data: { email: `a@${suffix}.test`, name: "Dr Adam" } });
    const x = await prisma.user.create({ data: { email: `x@${suffix}.test`, name: "Xavier Elsewhere" } });
    const { tenant, membership } = await TenantService.createWorkspace(o.id, { name: `dental ${suffix}`, nicheKey: "dental", demoData: false });
    tenants.push(tenant.id);
    owner = { tenantId: tenant.id, slug: tenant.slug, niche: "dental", terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER", timezone: "UTC" };
    const am = await prisma.membership.create({ data: { tenantId: tenant.id, userId: a.id, role: "ADMIN" } });
    admin = { ...owner, membershipId: am.id, role: "ADMIN" };
    const other = await TenantService.createWorkspace(x.id, { name: `garage ${suffix}`, nicheKey: "garage", demoData: false });
    tenants.push(other.tenant.id);
    otherMember = other.membership.id;
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.rateLimitBucket.deleteMany({ where: { key: { contains: suffix } } });
    await prisma.$disconnect();
  });

  it("is 404 until turned on, and validates resources and members on save", async () => {
    await expect(PublicBookingService.page(owner.slug)).rejects.toBeInstanceOf(NotFoundError);
    await expect(BookingPageService.save(owner, config({ services: [{ ...config().services![0], resource: "Bay 9" }] }))).rejects.toThrow(/unknown resource/);
    await expect(BookingPageService.save(owner, config({ services: [{ ...config().services![0], memberIds: [otherMember] }] }))).rejects.toThrow(/not a member/);
    await expect(BookingPageService.save(owner, { ...config(), services: [] })).rejects.toThrow();

    await BookingPageService.save(owner, config());
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: owner.tenantId, resourceType: "BookingPage", action: "settings_change" } });
    expect(audit?.actorId).toBe(owner.membershipId);
    const page = await PublicBookingService.page(owner.slug);
    expect(page.services.map((s) => s.id)).toEqual(["check-up", "cleaning"]);
    expect(page.services[0].price).toMatch(/2,500/);
    expect(page.dates.length).toBe(31);
    expect((await BookingPageService.get(owner)).config.services).toHaveLength(2);
  });

  it("books a slot: new record, booking, activity, audit, event, notification and the client's email", async () => {
    const { date, time } = await slot();
    const r = await PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time, ...client() }, freshIp());
    expect(r).toMatchObject({ status: "SCHEDULED", service: "Check-up", email: `ayesha@${suffix}.test` });
    const token = r.managePath.split("/").pop() as string;

    const b = await prisma.booking.findFirstOrThrow({ where: { tenantId: owner.tenantId, source: "booking_page" }, include: { entity: true } });
    expect(b).toMatchObject({ title: "Check-up", status: "SCHEDULED", resource: "Chair 1", assigneeId: admin.membershipId });
    expect(b.manageTokenHash).toHaveLength(64);
    expect(b.manageTokenHash).not.toContain(token);
    expect(b.notes).toContain("First visit");
    expect(b.entity).toMatchObject({ name: "Ayesha Khan", email: `ayesha@${suffix}.test`, source: "booking_page", ownerId: admin.membershipId });

    expect(await prisma.activity.count({ where: { tenantId: owner.tenantId, entityId: b.entityId, body: { contains: "booked online" } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { tenantId: owner.tenantId, resourceId: b.id, actorId: null, action: "create" } })).toBe(1);
    const n = await prisma.notification.findFirstOrThrow({ where: { tenantId: owner.tenantId, membershipId: admin.membershipId, type: "booking.requested" } });
    expect(n.title).toContain("Ayesha Khan");
    const mail = await prisma.emailMessage.findFirstOrThrow({ where: { tenantId: owner.tenantId, to: `ayesha@${suffix}.test`, kind: "booking.confirmation" } });
    expect(mail.text).toContain(`/book/${owner.slug}/manage/${token}`);

    // The slot is gone; the other chair-free service still has it.
    const after = await PublicBookingService.slots(owner.slug, { serviceId: "check-up", date }, freshIp());
    expect(after).not.toContain(time);
    expect(await PublicBookingService.slots(owner.slug, { serviceId: "cleaning", date }, freshIp())).toContain(time);
    await expect(PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time, ...client({ email: `late@${suffix}.test` }) }, freshIp())).rejects.toThrow(/just taken/);
  });

  it("reuses the record with the same email, fills a missing phone, and honours autoConfirm", async () => {
    await BookingPageService.save(owner, config({ autoConfirm: true, requirePhone: false }));
    const { date, time } = await slot("cleaning", 3);
    const r = await PublicBookingService.book(owner.slug, { serviceId: "cleaning", date, time, ...client({ email: `AYESHA@${suffix}.test`, phone: "" }) }, freshIp());
    expect(r.status).toBe("CONFIRMED");
    expect(await prisma.entity.count({ where: { tenantId: owner.tenantId, email: `ayesha@${suffix}.test` } })).toBe(1);
    // Nobody provides "cleaning": owners and admins are told.
    const b = await prisma.booking.findFirstOrThrow({ where: { tenantId: owner.tenantId, title: "Cleaning" } });
    expect(b.assigneeId).toBeNull();
    expect(await prisma.notification.count({ where: { tenantId: owner.tenantId, membershipId: owner.membershipId, type: "booking.requested" } })).toBe(1);
  });

  it("only one of two simultaneous bookings for the same slot wins", async () => {
    const { date, time } = await slot("check-up", 4);
    const results = await Promise.allSettled([
      PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time, ...client({ email: `race1@${suffix}.test` }) }, freshIp()),
      PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time, ...client({ email: `race2@${suffix}.test` }) }, freshIp()),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((x) => x.status === "rejected")).toHaveLength(1);
  });

  it("refuses honeypots, unknown services, closed dates, and too many bookings per email", async () => {
    const { date, time, times } = await slot("check-up", 5);
    await expect(PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time, ...client(), website: "http://spam" }, freshIp())).rejects.toThrow(/could not be sent/);
    await expect(PublicBookingService.book(owner.slug, { serviceId: "nope", date, time, ...client() }, freshIp())).rejects.toThrow(/no longer offered/);
    expect(await PublicBookingService.slots(owner.slug, { serviceId: "check-up", date: "2001-01-01" }, freshIp())).toEqual([]);

    const email = `busy@${suffix}.test`;
    for (let i = 0; i < PUBLIC_BOOKING_LIMITS.booksPerEmail; i++) {
      await PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time: times[i * 2], ...client({ email }) }, freshIp());
    }
    await expect(PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time: times[11], ...client({ email }) }, freshIp())).rejects.toThrow(/several bookings today/);
    const oneIp = freshIp();
    for (let i = 0; i < PUBLIC_BOOKING_LIMITS.booksPerIp; i++) await PublicBookingService.book(owner.slug, { serviceId: "nope", date, time, ...client({ email: `ip${i}@${suffix}.test` }) }, oneIp).catch(() => null);
    await expect(PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time: times[13], ...client({ email: `ipx@${suffix}.test` }) }, oneIp)).rejects.toThrow(/Too many bookings/);
  });

  it("shows the booking on its manage link and lets the client cancel once", async () => {
    const { date, time } = await slot("check-up", 6);
    const r = await PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time, ...client({ email: `cancel@${suffix}.test` }) }, freshIp());
    const token = r.managePath.split("/").pop() as string;
    expect(await PublicBookingService.manage("x".repeat(43))).toBeNull();
    expect(await PublicBookingService.manage("short")).toBeNull();
    const view = await PublicBookingService.manage(token);
    expect(view).toMatchObject({ title: "Check-up", status: "CONFIRMED", cancellable: true, slug: owner.slug });

    await PublicBookingService.cancel(token, { reason: "Feeling better" }, freshIp());
    const b = await prisma.booking.findFirstOrThrow({ where: { tenantId: owner.tenantId, entity: { email: `cancel@${suffix}.test` } } });
    expect(b.status).toBe("CANCELLED");
    expect(await prisma.activity.count({ where: { tenantId: owner.tenantId, entityId: b.entityId, body: { contains: "Feeling better" } } })).toBe(1);
    expect(await prisma.emailMessage.count({ where: { tenantId: owner.tenantId, to: `cancel@${suffix}.test`, kind: "booking.cancelled" } })).toBe(1);
    expect(await prisma.notification.count({ where: { tenantId: owner.tenantId, membershipId: admin.membershipId, title: { contains: "cancelled" } } })).toBe(1);
    expect((await PublicBookingService.manage(token))?.cancellable).toBe(false);
    await expect(PublicBookingService.cancel(token, {}, freshIp())).rejects.toThrow(/already cancelled/);
    // The slot is free again.
    expect(await PublicBookingService.slots(owner.slug, { serviceId: "check-up", date }, freshIp())).toContain(time);
  });

  it("refuses to cancel a booking that has started, and 404s once the page is off", async () => {
    const { date, time } = await slot("check-up", 7);
    const r = await PublicBookingService.book(owner.slug, { serviceId: "check-up", date, time, ...client({ email: `late2@${suffix}.test` }) }, freshIp());
    const token = r.managePath.split("/").pop() as string;
    await expect(PublicBookingService.cancel(token, {}, freshIp(), new Date(Date.now() + 40 * 86_400_000))).rejects.toThrow(/already started/);

    await BookingPageService.save(owner, { ...config(), enabled: false });
    await expect(PublicBookingService.page(owner.slug)).rejects.toBeInstanceOf(NotFoundError);
    await expect(PublicBookingService.slots(owner.slug, { serviceId: "check-up", date }, freshIp())).rejects.toBeInstanceOf(NotFoundError);
    // Existing manage links keep working.
    expect((await PublicBookingService.manage(token))?.bookingPageOpen).toBe(false);
  });
});
