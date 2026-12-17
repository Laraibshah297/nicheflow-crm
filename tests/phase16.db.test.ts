/** Account security: verification, password change, two-factor, deletion. Needs DATABASE_URL. */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { stepAt, totpAt } from "@/lib/totp";
import { AccountService, assertEmailVerified, EmailNotVerifiedError } from "@/server/services/account.service";
import { AuthService } from "@/server/services/auth.service";
import { __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TenantService } from "@/server/services/tenant.service";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p16${Date.now().toString(36)}`;
const PW = "correct-horse-1";

run("Phase 16 account security (db)", () => {
  let userId: string;
  const tenants: string[] = [];

  beforeAll(async () => {
    __setRateLimitStore(null);
    const u = await AuthService.register({ name: "Ana Account", email: `ana@${suffix}.test`, password: PW });
    userId = u.id;
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
  });

  it("emails a single-use confirmation link that verifies the address", async () => {
    await expect(assertEmailVerified(userId)).rejects.toBeInstanceOf(EmailNotVerifiedError);
    expect((await AccountService.sendVerification(userId)).sent).toBe(true);
    const mail = await prisma.emailMessage.findFirst({ where: { to: `ana@${suffix}.test`, kind: "email.verify" }, orderBy: { createdAt: "desc" } });
    const token = mail?.text.match(/\/verify-email\/([A-Za-z0-9_-]{43})/)?.[1];
    expect(token).toBeTruthy();
    expect(await AccountService.verifyEmail(token as string)).toEqual({ email: `ana@${suffix}.test` });
    expect(await AccountService.verifyEmail(token as string)).toBeNull();
    await expect(assertEmailVerified(userId)).resolves.toBeUndefined();
    expect((await AccountService.sendVerification(userId)).alreadyVerified).toBe(true);
    expect(await AccountService.verifyEmail("x".repeat(43))).toBeNull();
  });

  it("an expired link doesn't verify", async () => {
    const u = await AuthService.register({ name: "Late Larry", email: `late@${suffix}.test`, password: PW });
    const past = new Date(Date.now() - 49 * 3_600_000);
    await AccountService.sendVerification(u.id, past);
    const mail = await prisma.emailMessage.findFirst({ where: { to: `late@${suffix}.test`, kind: "email.verify" } });
    const token = mail?.text.match(/\/verify-email\/([A-Za-z0-9_-]{43})/)?.[1] as string;
    expect(await AccountService.verifyEmail(token)).toBeNull();
  });

  it("two-factor: set up, sign-in codes once per step, recovery codes once, turn off", async () => {
    const t0 = new Date(Date.UTC(2030, 0, 1, 12, 0, 0));
    const { secret, qrDataUrl } = await AccountService.beginTotp(userId);
    expect(qrDataUrl).toMatch(/^data:image\/png;base64,/);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { totpSecretEnc: true } });
    expect(stored.totpSecretEnc).not.toContain(secret); // encrypted at rest
    expect(decryptSecret(stored.totpSecretEnc as string)).toBe(secret);
    expect(await AccountService.requiresSecondFactor(userId)).toBe(false); // pending only

    await expect(AccountService.confirmTotp(userId, { code: "000000" }, t0)).rejects.toThrow(/didn't match/);
    const { recoveryCodes } = await AccountService.confirmTotp(userId, { code: totpAt(secret, stepAt(t0)) }, t0);
    expect(recoveryCodes).toHaveLength(10);
    expect(await AccountService.requiresSecondFactor(userId)).toBe(true);
    await expect(AccountService.beginTotp(userId)).rejects.toThrow(/already on/);

    // The step used to confirm can't be reused; the next one works once.
    expect(await AccountService.checkSecondFactor(userId, totpAt(secret, stepAt(t0)), t0)).toBe(false);
    const t1 = new Date(t0.getTime() + 30_000);
    expect(await AccountService.checkSecondFactor(userId, totpAt(secret, stepAt(t1)), t1)).toBe(true);
    expect(await AccountService.checkSecondFactor(userId, totpAt(secret, stepAt(t1)), t1)).toBe(false);

    // Recovery codes: case/dash-insensitive, single use.
    expect(await AccountService.checkSecondFactor(userId, recoveryCodes[0].toUpperCase().replace("-", " "))).toBe(true);
    expect(await AccountService.checkSecondFactor(userId, recoveryCodes[0])).toBe(false);
    expect(await AccountService.remainingRecoveryCodes(userId)).toBe(9);

    // New codes need an app code; the old ones stop working.
    const t2 = new Date(t1.getTime() + 60_000);
    const fresh = await AccountService.regenerateRecoveryCodes(userId, { code: totpAt(secret, stepAt(t2)) }, t2);
    expect(await AccountService.checkSecondFactor(userId, recoveryCodes[1])).toBe(false);
    expect(await AccountService.remainingRecoveryCodes(userId)).toBe(10);

    // Turning off needs the password and a code.
    await expect(AccountService.disableTotp(userId, { password: "wrong", code: fresh.recoveryCodes[0] })).rejects.toThrow(/password/);
    await AccountService.disableTotp(userId, { password: PW, code: fresh.recoveryCodes[0] });
    expect(await AccountService.requiresSecondFactor(userId)).toBe(false);
    expect(await prisma.recoveryCode.count({ where: { userId } })).toBe(0);
    const notices = await prisma.emailMessage.findMany({ where: { to: `ana@${suffix}.test`, kind: { in: ["security.2fa_on", "security.2fa_off"] } } });
    expect(notices).toHaveLength(2);
  });

  it("changing the password needs the current one and ends every session", async () => {
    const before = (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).sessionVersion;
    await expect(AccountService.changePassword(userId, { current: "nope", password: "another-pass-2", confirm: "another-pass-2" })).rejects.toThrow(/isn't right/);
    await expect(AccountService.changePassword(userId, { current: PW, password: "another-pass-2", confirm: "different" })).rejects.toThrow();
    await AccountService.changePassword(userId, { current: PW, password: "another-pass-2", confirm: "another-pass-2" });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(after.sessionVersion).toBe(before + 1);
    expect(await bcrypt.compare("another-pass-2", after.passwordHash as string)).toBe(true);
    expect(await AuthService.sessionValid(userId, before)).toBe(false);
    await AccountService.signOutEverywhere(userId);
    expect(await AuthService.sessionValid(userId, before + 1)).toBe(false);
  });

  it("deletion is blocked for a sole owner, then removes the person but keeps workspace data", async () => {
    const owner = await AuthService.register({ name: "Solo Owner", email: `solo@${suffix}.test`, password: PW });
    const { tenant } = await TenantService.createWorkspace(owner.id, { name: `Solo ${suffix}`, nicheKey: "dental", demoData: true });
    tenants.push(tenant.id);
    expect(await AccountService.deletionBlockers(owner.id)).toEqual([{ name: `Solo ${suffix}`, slug: tenant.slug }]);
    await expect(AccountService.deleteAccount(owner.id, { password: PW, confirm: "DELETE" })).rejects.toThrow(/only owner/);

    // A second owner unblocks it.
    const co = await AuthService.register({ name: "Co Owner", email: `co@${suffix}.test`, password: PW });
    await prisma.membership.create({ data: { tenantId: tenant.id, userId: co.id, role: "OWNER" } });
    const records = await prisma.entity.count({ where: { tenantId: tenant.id } });
    await expect(AccountService.deleteAccount(owner.id, { password: PW, confirm: "nope" })).rejects.toThrow();
    await expect(AccountService.deleteAccount(owner.id, { password: "bad", confirm: "DELETE" })).rejects.toThrow(/isn't right/);
    await AccountService.deleteAccount(owner.id, { password: PW, confirm: "DELETE" });

    expect(await prisma.user.findUnique({ where: { id: owner.id } })).toBeNull();
    expect(await prisma.entity.count({ where: { tenantId: tenant.id } })).toBe(records);
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: tenant.id, resourceType: "Membership", action: "delete" } });
    expect(audit?.changes).toMatchObject({ reason: "account_deleted" });
    expect(await prisma.emailMessage.count({ where: { to: `solo@${suffix}.test`, kind: "account.deleted" } })).toBe(1);
  });
});
