import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import { decryptSecret, encryptSecret, newToken, sha256Hex } from "@/lib/crypto";
import { appLink, renderEmail } from "@/lib/email";
import { looksLikeRecoveryCode, newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUri, verifyTotp } from "@/lib/totp";
import { changePasswordSchema, deleteAccountSchema, disableTotpSchema, otpCodeSchema, profileSchema, VERIFY_TOKEN_RE } from "@/lib/validation/account";
import { accountRepository } from "@/server/repositories/account.repository";
import { emailRepository } from "@/server/repositories/email.repository";
import { withTransaction } from "@/server/repositories/transaction";
import { userRepository } from "@/server/repositories/user.repository";
import { AuditService } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { RateLimiter } from "./rate-limit.service";

const BCRYPT_COST = 12;
export const VERIFY_TTL_HOURS = 48;
/** Per user: password checks on the account page, verification emails, 2FA confirmations. */
export const ACCOUNT_LIMITS = {
  password: { limit: 10, windowMs: 15 * 60_000 },
  verifyEmail: { limit: 3, windowMs: 60 * 60_000 },
  code: { limit: 10, windowMs: 15 * 60_000 },
};

export class TooManyAttemptsError extends Error {
  readonly code = "RATE_LIMITED";
  constructor() {
    super("Too many attempts. Wait 15 minutes and try again.");
  }
}

const hi = (name: string | null) => `Hi${name ? ` ${name}` : ""},`;

function verifyEmail(name: string | null, token: string) {
  return renderEmail("Confirm your email for NicheFlow", {
    heading: "Confirm your email address",
    paragraphs: [`${hi(name)} please confirm this is your email address. The link works for ${VERIFY_TTL_HOURS} hours.`],
    cta: { label: "Confirm email", url: appLink(`/verify-email/${token}`) },
    footer: "If you didn't create a NicheFlow account, ignore this email.",
  });
}

function securityEmail(name: string | null, subject: string, what: string) {
  return renderEmail(subject, {
    heading: subject.replace(/^Your NicheFlow /, "Your "),
    paragraphs: [`${hi(name)} ${what}`, "If this wasn't you, reset your password straight away and tell your workspace owner."],
    cta: { label: "Reset password", url: appLink("/forgot-password") },
  });
}

async function limited(key: string, l: { limit: number; windowMs: number }) {
  if (!(await RateLimiter.hit(key, l.limit, l.windowMs)).ok) throw new TooManyAttemptsError();
}

async function checkPassword(userId: string, password: string) {
  await limited(`acct-pw:${userId}`, ACCOUNT_LIMITS.password);
  const p = await accountRepository.profile(userId);
  if (!p) throw new NotFoundError("Account");
  if (!p.passwordHash || !(await bcrypt.compare(password, p.passwordHash))) throw new ValidationError("That password isn't right.");
  return p;
}

/**
 * A person's own account (docs/02 §6j): profile, password, email verification, two-factor sign-in
 * with recovery codes, signing out everywhere and deleting the account. Never tenant-scoped.
 */
export const AccountService = {
  async overview(userId: string) {
    const p = await accountRepository.profile(userId);
    if (!p) throw new NotFoundError("Account");
    return {
      name: p.name,
      email: p.email,
      emailVerified: p.emailVerified,
      createdAt: p.createdAt,
      hasPassword: Boolean(p.passwordHash),
      google: p.accounts.some((a) => a.provider === "google"),
      totpEnabled: Boolean(p.totpEnabledAt),
      recoveryCodesLeft: p._count.recoveryCodes,
    };
  },

  async updateName(userId: string, raw: unknown) {
    const { name } = profileSchema.parse(raw);
    await accountRepository.updateName(userId, name);
    return { name };
  },

  /** Ends every session, this one included: the caller sends the user to sign in again. */
  async changePassword(userId: string, raw: unknown) {
    const input = changePasswordSchema.parse(raw);
    const p = await checkPassword(userId, input.current);
    const hash = await bcrypt.hash(input.password, BCRYPT_COST);
    await withTransaction(async (tx) => {
      await userRepository.setPassword(tx, userId, hash);
      await emailRepository.enqueueSystem(tx, {
        kind: "password.changed",
        to: p.email,
        ...securityEmail(p.name, "Your NicheFlow password was changed", "the password for your NicheFlow account was just changed and every device was signed out."),
      });
    });
  },

  async signOutEverywhere(userId: string) {
    await accountRepository.bumpSessionVersion(userId);
  },

  // ── Email verification ────────────────────────────────────────────────────
  /** Queues a confirmation link (no-op when already confirmed). Rate limited per user. */
  async sendVerification(userId: string, now = new Date()) {
    const user = await accountRepository.profile(userId);
    if (!user) throw new NotFoundError("Account");
    if (user.emailVerified) return { sent: false, alreadyVerified: true };
    await limited(`verify-email:${userId}`, ACCOUNT_LIMITS.verifyEmail);
    const token = newToken();
    await withTransaction(async (tx) => {
      await accountRepository.issueVerification(tx, userId, sha256Hex(token), new Date(now.getTime() + VERIFY_TTL_HOURS * 3_600_000));
      await emailRepository.enqueueSystem(tx, { kind: "email.verify", to: user.email, ...verifyEmail(user.name, token) });
    });
    return { sent: true, alreadyVerified: false };
  },

  /** From the emailed link. Null when the link is invalid, used or expired. */
  async verifyEmail(token: string, now = new Date()) {
    if (!VERIFY_TOKEN_RE.test(token)) return null;
    return withTransaction(async (tx) => {
      const row = await accountRepository.liveVerification(tx, sha256Hex(token), now);
      if (!row) return null;
      if (!(await accountRepository.consumeVerification(tx, row.id, row.userId, now))) return null;
      return { email: row.user.email };
    });
  },

  markVerified: (userId: string, now = new Date()) => accountRepository.markVerified(userId, now),

  async isVerified(userId: string) {
    return Boolean((await accountRepository.profile(userId))?.emailVerified);
  },

  // ── Two-factor ────────────────────────────────────────────────────────────
  /** Step 1: a new secret, shown as a QR code and as text for manual entry. */
  async beginTotp(userId: string) {
    const p = await accountRepository.profile(userId);
    if (!p) throw new NotFoundError("Account");
    if (p.totpEnabledAt) throw new ValidationError("Two-factor sign-in is already on.");
    const secret = newTotpSecret();
    if (!(await accountRepository.setPendingTotp(userId, encryptSecret(secret)))) throw new ValidationError("Two-factor sign-in is already on.");
    const uri = otpauthUri(secret, p.email);
    const qrDataUrl = await QRCode.toDataURL(uri, { margin: 1, width: 220, errorCorrectionLevel: "M" });
    return { secret, uri, qrDataUrl };
  },

  /** Step 2: the first code from the app turns it on and returns 10 recovery codes, shown once. */
  async confirmTotp(userId: string, raw: unknown, now = new Date()) {
    const { code } = otpCodeSchema.parse(raw);
    await limited(`acct-code:${userId}`, ACCOUNT_LIMITS.code);
    const f = await accountRepository.secondFactor(userId);
    if (!f?.totpSecretEnc || f.totpEnabledAt) throw new ValidationError("Start the set-up again.");
    const step = verifyTotp(decryptSecret(f.totpSecretEnc), code, now);
    if (step === null) throw new ValidationError("That code didn't match. Check the time on your phone and try the newest code.");
    const codes = newRecoveryCodes();
    const p = await accountRepository.profile(userId);
    await withTransaction(async (tx) => {
      if (!(await accountRepository.enableTotp(tx, userId, step, now))) throw new ValidationError("Start the set-up again.");
      await accountRepository.replaceRecoveryCodes(tx, userId, codes.map((c) => sha256Hex(normalizeRecoveryCode(c))));
      await emailRepository.enqueueSystem(tx, {
        kind: "security.2fa_on",
        to: f.email,
        ...securityEmail(p?.name ?? null, "Your NicheFlow account now uses two-factor sign-in", "two-factor sign-in was turned on for your NicheFlow account. You'll need a code from your authenticator app each time you sign in."),
      });
    });
    return { recoveryCodes: codes };
  },

  /** Needs a current code: whoever holds only the session can't lock the owner out. */
  async regenerateRecoveryCodes(userId: string, raw: unknown, now = new Date()) {
    const { code } = otpCodeSchema.parse(raw);
    await limited(`acct-code:${userId}`, ACCOUNT_LIMITS.code);
    if (!(await AccountService.checkSecondFactor(userId, code, now, { allowRecovery: false }))) throw new ValidationError("That code didn't match.");
    const codes = newRecoveryCodes();
    await withTransaction((tx) => accountRepository.replaceRecoveryCodes(tx, userId, codes.map((c) => sha256Hex(normalizeRecoveryCode(c)))));
    return { recoveryCodes: codes };
  },

  async disableTotp(userId: string, raw: unknown, now = new Date()) {
    const input = disableTotpSchema.parse(raw);
    await checkPassword(userId, input.password);
    if (!(await AccountService.checkSecondFactor(userId, input.code, now))) throw new ValidationError("That code didn't match.");
    await withTransaction(async (tx) => {
      const u = await accountRepository.disableTotp(tx, userId);
      await emailRepository.enqueueSystem(tx, {
        kind: "security.2fa_off",
        to: u.email,
        ...securityEmail(u.name, "Two-factor sign-in was turned off", "two-factor sign-in was turned off for your NicheFlow account."),
      });
    });
  },

  /** Does this user need a second factor at sign-in? */
  async requiresSecondFactor(userId: string) {
    return Boolean((await accountRepository.secondFactor(userId))?.totpEnabledAt);
  },

  /** An authenticator code (once per 30-second step) or an unused recovery code. */
  async checkSecondFactor(userId: string, code: string, now = new Date(), opts: { allowRecovery?: boolean } = {}) {
    const f = await accountRepository.secondFactor(userId);
    if (!f?.totpEnabledAt || !f.totpSecretEnc) return false;
    const c = code.trim();
    if ((opts.allowRecovery ?? true) && looksLikeRecoveryCode(c) && !/^\d+$/.test(c)) {
      return accountRepository.consumeRecoveryCode(userId, sha256Hex(normalizeRecoveryCode(c)), now);
    }
    const step = verifyTotp(decryptSecret(f.totpSecretEnc), c, now, f.totpLastStep);
    return step !== null && (await accountRepository.claimTotpStep(userId, step));
  },

  remainingRecoveryCodes: (userId: string) => accountRepository.remainingRecoveryCodes(userId),

  // ── Deletion ──────────────────────────────────────────────────────────────
  /** Workspaces that would be left without an owner: these block deletion until handled. */
  async deletionBlockers(userId: string) {
    return withTransaction(async (tx) => (await accountRepository.ownedWorkspaces(tx, userId)).filter((w) => w.owners <= 1).map(({ name, slug }) => ({ name, slug })));
  },

  /**
   * Deletes the person and their memberships. Records they owned stay in each workspace,
   * unassigned. Refused while they are the only owner of a live workspace.
   */
  async deleteAccount(userId: string, raw: unknown) {
    const input = deleteAccountSchema.parse(raw);
    const p = await accountRepository.profile(userId);
    if (!p) throw new NotFoundError("Account");
    if (p.passwordHash) await checkPassword(userId, input.password);
    await withTransaction(async (tx) => {
      const blockers = (await accountRepository.ownedWorkspaces(tx, userId)).filter((w) => w.owners <= 1);
      if (blockers.length) {
        throw new ValidationError(
          `You're the only owner of ${blockers.map((b) => b.name).join(", ")}. Make someone else an owner, or delete the workspace in Settings → General, first.`,
        );
      }
      for (const m of await accountRepository.memberships(tx, userId)) {
        await AuditService.recordSystem(tx, m.tenantId, { action: "delete", resourceType: "Membership", resourceId: m.id, changes: { reason: "account_deleted", email: p.email, role: m.role } });
      }
      await accountRepository.deleteUser(tx, userId);
      await emailRepository.enqueueSystem(tx, {
        kind: "account.deleted",
        to: p.email,
        ...renderEmail("Your NicheFlow account was deleted", {
          heading: "Your account was deleted",
          paragraphs: [`${hi(p.name)} your NicheFlow account and your access to its workspaces have been deleted. Thanks for trying NicheFlow.`],
        }),
      });
    });
  },
};

export class EmailNotVerifiedError extends Error {
  readonly code = "FORBIDDEN";
  constructor() {
    super("Confirm your email address first: we sent you a link (you can resend it from the banner or your account page).");
  }
}

/** Anti-abuse gate for actions that email people outside the account (invites, invoices). */
export async function assertEmailVerified(userId: string) {
  if (!(await AccountService.isVerified(userId))) throw new EmailNotVerifiedError();
}
