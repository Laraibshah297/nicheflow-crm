import bcrypt from "bcryptjs";
import { newToken, sha256Hex } from "@/lib/crypto";
import { appLink, renderEmail } from "@/lib/email";
import { forgotPasswordSchema, RESET_TOKEN_RE, resetPasswordSchema, signInSchema, signUpSchema, type SignUpInput } from "@/lib/validation/auth";
import { emailRepository } from "@/server/repositories/email.repository";
import { passwordResetRepository } from "@/server/repositories/password-reset.repository";
import { withTransaction } from "@/server/repositories/transaction";
import { userRepository } from "@/server/repositories/user.repository";
import { LOGIN_LIMIT, RateLimiter, RESET_LIMIT, SIGNUP_LIMIT } from "./rate-limit.service";

export class EmailTakenError extends Error {
  readonly code = "CONFLICT";
  constructor() {
    super("An account with this email already exists.");
  }
}

const BCRYPT_COST = 12;
// Compared against when the user doesn't exist, so response time doesn't reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync("nicheflow-timing-guard", BCRYPT_COST);

const emailKey = (email: string) => `login:${email.trim().toLowerCase().slice(0, 254)}`;
const ipKey = (ip: string) => `login-ip:${ip}`;

export class InvalidResetLinkError extends Error {
  readonly code = "VALIDATION";
  constructor() {
    super("This reset link is invalid or has expired. Request a new one.");
  }
}

export const RESET_TTL_MINUTES = 60;

function resetEmail(name: string | null, token: string) {
  return renderEmail("Reset your NicheFlow password", {
    heading: "Reset your password",
    paragraphs: [`Hi${name ? ` ${name}` : ""}, someone (hopefully you) asked to reset the password for this NicheFlow account. The link works once, for ${RESET_TTL_MINUTES} minutes.`],
    cta: { label: "Choose a new password", url: appLink(`/reset-password/${token}`) },
    footer: "If you didn't ask for this, ignore this email — your password stays the same.",
  });
}

function changedEmail(name: string | null) {
  return renderEmail("Your NicheFlow password was changed", {
    heading: "Your password was changed",
    paragraphs: [
      `Hi${name ? ` ${name}` : ""}, the password for this NicheFlow account was just changed, and every other signed-in device was signed out.`,
      "If this wasn't you, reset your password straight away and tell your workspace owner.",
    ],
    cta: { label: "Reset password", url: appLink("/forgot-password") },
  });
}

export const AuthService = {
  /** Too many failed sign-ins for this email (or from this address) in the last window? */
  async loginBlocked(email: string, ip: string) {
    const [byEmail, byIp] = await Promise.all([
      RateLimiter.check(emailKey(email), LOGIN_LIMIT.perEmail, LOGIN_LIMIT.windowMs),
      RateLimiter.check(ipKey(ip), LOGIN_LIMIT.perIp, LOGIN_LIMIT.windowMs),
    ]);
    return !byEmail.ok || !byIp.ok;
  },

  /** Only failures count, so people who sign in often are never locked out. */
  async recordLoginFailure(email: string, ip: string) {
    await Promise.all([
      RateLimiter.hit(emailKey(email), LOGIN_LIMIT.perEmail, LOGIN_LIMIT.windowMs),
      RateLimiter.hit(ipKey(ip), LOGIN_LIMIT.perIp, LOGIN_LIMIT.windowMs),
    ]);
  },

  async clearLoginFailures(email: string) {
    await RateLimiter.reset(emailKey(email));
  },

  /** Every sign-up attempt counts. */
  async signupAllowed(ip: string) {
    return (await RateLimiter.hit(`signup-ip:${ip}`, SIGNUP_LIMIT.perIp, SIGNUP_LIMIT.windowMs)).ok;
  },

  async register(raw: SignUpInput) {
    const input = signUpSchema.parse(raw);
    if (await userRepository.findByEmail(input.email)) throw new EmailTakenError();
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
    const user = await userRepository.create({ name: input.name, email: input.email, passwordHash });
    return { id: user.id, name: user.name, email: user.email };
  },

  /**
   * "Forgot password". Says nothing about whether the email has an account (the caller always
   * shows the same message). Rate limited per email and per IP; the mail goes through the outbox.
   */
  async requestPasswordReset(raw: unknown, ip: string, now = new Date()) {
    const { email } = forgotPasswordSchema.parse(raw);
    const [byEmail, byIp] = await Promise.all([
      RateLimiter.hit(`reset:${email}`, RESET_LIMIT.perEmail, RESET_LIMIT.windowMs),
      RateLimiter.hit(`reset-ip:${ip}`, RESET_LIMIT.perIp, RESET_LIMIT.windowMs),
    ]);
    if (!byEmail.ok || !byIp.ok) return { queued: false };
    const user = await userRepository.findByEmail(email);
    if (!user) return { queued: false };
    const token = newToken();
    await withTransaction(async (tx) => {
      await passwordResetRepository.issue(tx, user.id, sha256Hex(token), new Date(now.getTime() + RESET_TTL_MINUTES * 60_000));
      await emailRepository.enqueueSystem(tx, { kind: "password.reset", to: user.email, ...resetEmail(user.name, token) });
    });
    return { queued: true };
  },

  /** For the reset page: whose link is this (null when invalid, used or expired)? */
  async resetLinkFor(token: string, now = new Date()) {
    if (!RESET_TOKEN_RE.test(token)) return null;
    const row = await passwordResetRepository.findLive(sha256Hex(token), now);
    return row ? { email: row.user.email } : null;
  },

  /**
   * Set a new password from a reset link: single use, bumps `sessionVersion` (every existing
   * session ends), clears the login lockout, and emails a "password changed" notice.
   */
  async resetPassword(token: string, raw: unknown, now = new Date()) {
    const input = resetPasswordSchema.parse(raw);
    if (!RESET_TOKEN_RE.test(token)) throw new InvalidResetLinkError();
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
    const user = await withTransaction(async (tx) => {
      const row = await passwordResetRepository.findLive(sha256Hex(token), now, tx);
      if (!row || !(await passwordResetRepository.consume(tx, row.id, now))) throw new InvalidResetLinkError();
      const u = await userRepository.setPassword(tx, row.userId, passwordHash);
      await emailRepository.enqueueSystem(tx, { kind: "password.changed", to: u.email, ...changedEmail(u.name) });
      return u;
    });
    await RateLimiter.reset(emailKey(user.email));
    return { email: user.email };
  },

  /** Session version to stamp into a new JWT; and whether an existing JWT's stamp is still current. */
  currentSessionVersion: (userId: string) => userRepository.sessionVersion(userId),
  async sessionValid(userId: string, stamped: number) {
    const v = await userRepository.sessionVersion(userId);
    return v !== null && v === stamped;
  },

  /** Returns the user on success, null on any failure (never says which part was wrong). */
  async verifyCredentials(email: string, password: string) {
    const parsed = signInSchema.safeParse({ email, password });
    if (!parsed.success) return null;
    const user = await userRepository.findByEmail(parsed.data.email);
    const ok = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user?.passwordHash || !ok) return null;
    return { id: user.id, name: user.name, email: user.email, image: user.image };
  },
};

export { signInSchema, signUpSchema };
