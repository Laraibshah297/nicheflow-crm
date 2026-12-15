/** DB-backed tests for AuthService and membership-checked tenant lookup. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import { AuthService, EmailTakenError } from "@/server/services/auth.service";
import { TenantService } from "@/server/services/tenant.service";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `a${Date.now().toString(36)}`;
const email = (l: string) => `${l}@${suffix}.test`;

run("AuthService (db)", () => {
  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { memberships: { some: { user: { email: { endsWith: `@${suffix}.test` } } } } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("registers with a bcrypt hash, normalises email, and verifies credentials", async () => {
    const u = await AuthService.register({ name: "Ayesha", email: email("Ayesha").toUpperCase(), password: "correct horse" });
    expect(u.email).toBe(email("ayesha"));
    const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(await AuthService.verifyCredentials(email("ayesha"), "correct horse")).toMatchObject({ id: u.id });
    expect(await AuthService.verifyCredentials(email("ayesha"), "wrong password")).toBeNull();
    expect(await AuthService.verifyCredentials(email("nobody"), "correct horse")).toBeNull();
  });

  it("rejects duplicate emails", async () => {
    await expect(AuthService.register({ name: "Dup", email: email("ayesha"), password: "another pass" })).rejects.toBeInstanceOf(EmailTakenError);
  });

  it("findMembershipBySlug only resolves workspaces the user belongs to", async () => {
    const owner = await AuthService.register({ name: "Owner", email: email("owner"), password: "password123" });
    const outsider = await AuthService.register({ name: "Out", email: email("outsider"), password: "password123" });
    const { tenant } = await TenantService.createWorkspace(owner.id, { name: `Iso ${suffix}`, nicheKey: "law", demoData: false });

    const mine = await tenantRepository.findMembershipBySlug(tenant.slug, owner.id);
    expect(mine?.role).toBe("OWNER");
    expect(mine?.tenant.id).toBe(tenant.id);
    expect(await tenantRepository.findMembershipBySlug(tenant.slug, outsider.id)).toBeNull();

    await prisma.tenant.update({ where: { id: tenant.id }, data: { deletedAt: new Date() } });
    expect(await tenantRepository.findMembershipBySlug(tenant.slug, owner.id)).toBeNull();
  });
});
