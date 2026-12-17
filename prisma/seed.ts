/**
 * Demo seed: one workspace per niche, provisioned through the SAME TenantService/BlueprintService
 * path used by onboarding — so a green seed doubles as an integration test of provisioning.
 * See docs/06-DEPLOYMENT-AND-TESTING.md §2.
 *
 *   npm run db:seed     (idempotent: deletes previous demo users/workspaces first)
 */
import bcrypt from "bcryptjs";
import { PrismaClient, type Role } from "@prisma/client";
import { NICHE_BLUEPRINTS } from "../src/config/niches";
import { bookingPageSchema, defaultBookingPage } from "../src/lib/booking-page";
import { TenantService } from "../src/server/services/tenant.service";
import type { NicheKey } from "../src/types/blueprint";

const prisma = new PrismaClient();
const DEMO_DOMAIN = "nicheflow.dev";
const PASSWORD = process.env.SEED_DEMO_PASSWORD ?? "demo12345";

const WORKSPACES: Array<{ niche: NicheKey; name: string; slug: string; user: string; timezone: string; country: string }> = [
  { niche: "dental", name: "Smile Dental Clinic", slug: "smile-dental", user: "dental", timezone: "Asia/Karachi", country: "PK" },
  { niche: "medical", name: "CityCare Clinic", slug: "citycare-clinic", user: "medical", timezone: "Asia/Karachi", country: "PK" },
  { niche: "garage", name: "Torque Auto Garage", slug: "torque-garage", user: "garage", timezone: "Asia/Karachi", country: "PK" },
  { niche: "software", name: "PixelForge Studio", slug: "pixelforge-studio", user: "software", timezone: "Asia/Dubai", country: "AE" },
  { niche: "fintech", name: "PayLoop", slug: "payloop-fintech", user: "fintech", timezone: "Asia/Dubai", country: "AE" },
  { niche: "accounting", name: "LedgerLine Tax Advisors", slug: "ledgerline-tax", user: "accounting", timezone: "Asia/Karachi", country: "PK" },
  { niche: "ecommerce", name: "UrbanThread", slug: "urbanthread-store", user: "ecommerce", timezone: "Asia/Karachi", country: "PK" },
  { niche: "real_estate", name: "Keystone Realty", slug: "keystone-realty", user: "realestate", timezone: "Asia/Karachi", country: "PK" },
  { niche: "law", name: "Veritas Law Associates", slug: "veritas-law", user: "law", timezone: "Europe/London", country: "GB" },
  { niche: "custom", name: "Acme (Custom)", slug: "acme-custom", user: "custom", timezone: "UTC", country: "US" },
];

const STAFF_IN = ["smile-dental", "torque-garage"];

async function upsertUser(local: string, name: string, passwordHash: string) {
  return prisma.user.upsert({
    where: { email: `${local}@${DEMO_DOMAIN}` },
    create: { email: `${local}@${DEMO_DOMAIN}`, name, passwordHash, emailVerified: new Date() },
    update: { name, passwordHash },
  });
}

async function addMember(tenantId: string, userId: string, role: Role) {
  await prisma.membership.upsert({
    where: { tenantId_userId: { tenantId, userId } },
    create: { tenantId, userId, role },
    update: { role },
  });
}

/** Public booking page demo (docs/02 §6g): live at /book/smile-dental. */
async function seedBookingPage(tenantId: string) {
  const t = await prisma.tenant.findFirstOrThrow({ where: { id: tenantId }, select: { settings: true } });
  const admin = await prisma.membership.findFirst({ where: { tenantId, role: "ADMIN" }, select: { id: true } });
  const page = bookingPageSchema.parse({
    ...defaultBookingPage(),
    enabled: true,
    title: "Book a dental appointment",
    intro: "Pick a treatment and a time that suits you. New patients welcome.",
    autoConfirm: false,
    confirmationNote: "Please arrive 10 minutes early. Free parking behind the clinic.",
    hours: [0, 1, 2, 3, 4, 5, 6].map((i) => (i < 5 ? { open: true, start: "09:00", end: "17:00" } : i === 5 ? { open: true, start: "10:00", end: "14:00" } : { open: false, start: "09:00", end: "17:00" })),
    services: [
      { id: "check-up", name: "Check-up", durationMinutes: 30, description: "Routine examination and advice.", price: 2500, resource: "Chair 1", memberIds: admin ? [admin.id] : [] },
      { id: "cleaning", name: "Scale & polish", durationMinutes: 45, description: "Cleaning by our hygienist.", price: 4000, resource: "Hygienist Room", memberIds: [] },
      { id: "consultation", name: "Consultation", durationMinutes: 30, description: "Discuss implants, braces or whitening.", price: null, resource: "Chair 2", memberIds: [] },
    ],
  });
  const bookingReminders = { enabled: true, hoursBefore: 24, note: "Need to reschedule? Call us on 042-111-222." };
  await prisma.tenant.update({ where: { id: tenantId }, data: { settings: { ...(t.settings as Record<string, unknown>), bookingPage: page, bookingReminders } } });
}

async function main() {
  const started = Date.now();
  console.log("🌱 Seeding NicheFlow demo data…");

  // Clean previous demo run (cascades to all tenant-owned rows)
  const deleted = await prisma.tenant.deleteMany({ where: { slug: { in: WORKSPACES.map((w) => w.slug) } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${DEMO_DOMAIN}` } } });
  if (deleted.count) console.log(`   removed ${deleted.count} previous demo workspaces`);

  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const owner = await upsertUser("owner", "Demo Owner", passwordHash);
  const staff = await upsertUser("staff", "Bilal (Front Desk)", passwordHash);

  const rows: Array<Record<string, string | number>> = [];
  for (const w of WORKSPACES) {
    const nicheUser = await upsertUser(w.user, `${NICHE_BLUEPRINTS[w.niche].name} Admin`, passwordHash);

    // Owner creates every workspace (exercises onboarding path), niche user becomes ADMIN
    const { tenant, summary } = await TenantService.createWorkspace(owner.id, {
      name: w.name,
      slug: w.slug,
      nicheKey: w.niche,
      timezone: w.timezone,
      country: w.country,
      demoData: true,
    });
    // Demo workspaces get every feature, with no end date.
    await prisma.tenant.update({ where: { id: tenant.id }, data: { plan: "business", planTrial: false, planUntil: null, planNote: "Demo workspace" } });
    await addMember(tenant.id, nicheUser.id, "ADMIN");
    if (STAFF_IN.includes(w.slug)) await addMember(tenant.id, staff.id, "STAFF");
    if (w.slug === "smile-dental") await seedBookingPage(tenant.id);

    rows.push({
      workspace: w.slug,
      niche: w.niche,
      login: `${w.user}@${DEMO_DOMAIN}`,
      stages: summary.stages,
      fields: summary.fields,
      kpis: summary.kpis,
      records: summary.demo.entities,
      deals: summary.demo.deals,
      bookings: summary.demo.bookings,
    });
  }

  console.table(rows);
  console.log(`✅ Done in ${((Date.now() - started) / 1000).toFixed(1)}s — password for all demo users: "${PASSWORD}"`);
  console.log(`   owner@${DEMO_DOMAIN} owns all workspaces · staff@${DEMO_DOMAIN} is STAFF in ${STAFF_IN.join(", ")}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
