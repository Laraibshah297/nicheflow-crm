/** InvoiceService against a real DB: numbering, totals, status flow, invoice.paid, convert, overdue. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { EntityService } from "@/server/services/entity.service";
import { InvoiceService } from "@/server/services/invoice.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `i${Date.now().toString(36)}`;

run("InvoiceService (db)", () => {
  let dental: ServiceContext;
  let garage: ServiceContext;
  let demo: ServiceContext;
  let staff: ServiceContext;
  let patientId: string;
  const line = (description: string, quantity: number | string, unitPrice: number | string) => ({ description, quantity, unitPrice });

  beforeAll(async () => {
    const u = await prisma.user.create({ data: { email: `o@${suffix}.test` } });
    const s = await prisma.user.create({ data: { email: `s@${suffix}.test` } });
    const mk = async (nicheKey: "dental" | "garage", demoData: boolean) => {
      const { tenant, membership } = await TenantService.createWorkspace(u.id, { name: `${nicheKey} ${suffix}`, nicheKey, demoData });
      await prisma.tenant.update({ where: { id: tenant.id }, data: { currency: "PKR", timezone: "Asia/Karachi" } });
      return {
        tenantId: tenant.id, slug: tenant.slug, niche: nicheKey, terminology: tenant.terminology as ServiceContext["terminology"],
        membershipId: membership.id, role: "OWNER" as const, timezone: "Asia/Karachi",
      };
    };
    dental = await mk("dental", false);
    garage = await mk("garage", false);
    demo = await mk("dental", true);
    const sm = await prisma.membership.create({ data: { tenantId: dental.tenantId, userId: s.id, role: "STAFF" } });
    staff = { ...dental, membershipId: sm.id, role: "STAFF" };
    await prisma.webhookEndpoint.create({ data: { tenantId: dental.tenantId, url: "https://example.test/hook", events: ["invoice.paid"], secretEnc: "x" } });
    patientId = (await EntityService.create(dental, { name: "Bilal Billing", customData: {} })).id;
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: [dental.tenantId, garage.tenantId, demo.tenantId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("numbers per tenant and kind, in cents-exact totals, in the tenant currency", async () => {
    const a = await InvoiceService.create(dental, { entityId: patientId, issuedAt: "2027-01-10", dueAt: "2027-01-24", taxRate: "17", lineItems: [line("Crown", 2, "1234.56")] });
    expect(a).toMatchObject({ number: "INV-1001", status: "DRAFT", currency: "PKR", subtotal: 2469.12, tax: 419.75, total: 2888.87, issuedAt: "2027-01-10", dueAt: "2027-01-24" });
    const q = await InvoiceService.create(dental, { kind: "QUOTE", entityId: patientId, issuedAt: "2027-01-10", lineItems: [line("Implant", 1, 90000)] });
    expect(q.number).toBe("Q-1001");
    // Concurrent creates never collide.
    const many = await Promise.all(Array.from({ length: 6 }, () => InvoiceService.create(dental, { entityId: patientId, issuedAt: "2027-01-11", lineItems: [line("Check", 1, 10)] })));
    expect(new Set(many.map((m) => m.number)).size).toBe(6);
    expect(many.map((m) => Number(m.number.slice(4))).sort((x, y) => x - y)).toEqual([1002, 1003, 1004, 1005, 1006, 1007]);
  });

  it("continues after seeded demo numbers", async () => {
    const seeded = await prisma.invoice.findMany({ where: { tenantId: demo.tenantId }, select: { number: true } });
    const max = Math.max(...seeded.map((s) => Number(s.number.replace(/\D/g, ""))));
    const e = await prisma.entity.findFirstOrThrow({ where: { tenantId: demo.tenantId } });
    const inv = await InvoiceService.create(demo, { entityId: e.id, issuedAt: "2027-01-10", lineItems: [line("x", 1, 1)] });
    expect(inv.number).toBe(`INV-${Math.max(max + 1, 1001)}`);
  });

  it("rejects cross-tenant records and keeps lists tenant-scoped", async () => {
    await expect(InvoiceService.create(garage, { entityId: patientId, issuedAt: "2027-01-10", lineItems: [line("x", 1, 1)] })).rejects.toThrow(/not found/i);
    expect((await InvoiceService.list(garage, {})).items).toHaveLength(0);
    const mine = await InvoiceService.list(dental, {});
    expect(mine.items.every((i) => i.kind === "INVOICE")).toBe(true);
    expect(mine.byStatus.DRAFT?.count).toBeGreaterThanOrEqual(7);
  });

  it("edits drafts only, enforces the status flow and emits invoice.paid once", async () => {
    const inv = await InvoiceService.create(dental, { entityId: patientId, issuedAt: "2027-02-01", dueAt: "2027-02-15", lineItems: [line("Scaling", 1, 3000)] });
    await InvoiceService.update(dental, inv.id, { entityId: patientId, issuedAt: "2027-02-01", dueAt: "2027-02-15", lineItems: [line("Scaling", 1, 3000), line("Polish", 1, 1500)] });
    await expect(InvoiceService.setStatus(dental, { id: inv.id, status: "PAID" })).rejects.toThrow(/can't be marked paid/);
    const sent = await InvoiceService.setStatus(dental, { id: inv.id, status: "SENT" });
    expect(sent.sentAt).not.toBeNull();
    await expect(InvoiceService.update(dental, inv.id, { entityId: patientId, issuedAt: "2027-02-01", lineItems: [line("x", 1, 1)] })).rejects.toThrow(/Only drafts/);
    await expect(InvoiceService.setStatus(staff, { id: inv.id, status: "PAID" })).rejects.toThrow(/managers/);
    const paid = await InvoiceService.setStatus(dental, { id: inv.id, status: "PAID" });
    expect(paid).toMatchObject({ status: "PAID", total: 4500 });
    await expect(InvoiceService.setStatus(dental, { id: inv.id, status: "VOID" })).rejects.toThrow();
    const events = await prisma.webhookDelivery.findMany({ where: { tenantId: dental.tenantId, event: "invoice.paid" } });
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ data: { invoice: { id: inv.id, total: "4500.00", currency: "PKR", status: "PAID" }, entity: { id: patientId } } });
    expect(await prisma.activity.count({ where: { entityId: patientId, body: { contains: `${inv.number} marked paid` } } })).toBe(1);
    await expect(InvoiceService.remove(dental, inv.id)).rejects.toThrow(/Only drafts/);
  });

  it("converts an accepted quote once", async () => {
    const q = await InvoiceService.create(dental, { kind: "QUOTE", entityId: patientId, issuedAt: "2027-03-01", taxRate: 5, lineItems: [line("Braces", 1, 120000)] });
    await expect(InvoiceService.convert(dental, q.id)).rejects.toThrow(/accepted/);
    await InvoiceService.setStatus(dental, { id: q.id, status: "SENT" });
    await InvoiceService.setStatus(dental, { id: q.id, status: "ACCEPTED" });
    const inv = await InvoiceService.convert(dental, q.id);
    expect(inv).toMatchObject({ kind: "INVOICE", status: "DRAFT", sourceQuoteId: q.id, total: 126000, taxRate: 5 });
    await expect(InvoiceService.convert(dental, q.id)).rejects.toThrow(/Already converted/);
    expect((await InvoiceService.detail(dental, q.id))?.convertedTo?.id).toBe(inv.id);
  });

  it("flags sent invoices overdue by the tenant's calendar and deletes drafts only", async () => {
    const inv = await InvoiceService.create(dental, { entityId: patientId, issuedAt: "2027-04-01", dueAt: "2027-04-10", lineItems: [line("Late", 1, 100)] });
    await InvoiceService.setStatus(dental, { id: inv.id, status: "SENT" });
    // 2027-04-10 23:30 Karachi = 18:30 UTC: still due today.
    await InvoiceService.markOverdue(new Date("2027-04-10T18:30:00Z"));
    expect((await InvoiceService.detail(dental, inv.id))?.status).toBe("SENT");
    // 2027-04-11 00:30 Karachi = 2027-04-10 19:30 UTC: overdue.
    await InvoiceService.markOverdue(new Date("2027-04-10T19:30:00Z"));
    expect((await InvoiceService.detail(dental, inv.id))?.status).toBe("OVERDUE");
    expect((await InvoiceService.setStatus(dental, { id: inv.id, status: "PAID" })).status).toBe("PAID");

    const draft = await InvoiceService.create(dental, { entityId: patientId, issuedAt: "2027-04-01", lineItems: [line("Temp", 1, 1)] });
    await expect(InvoiceService.remove(staff, draft.id)).rejects.toThrow();
    await InvoiceService.remove(dental, draft.id);
    expect(await InvoiceService.detail(dental, draft.id)).toBeNull();
  });
});
