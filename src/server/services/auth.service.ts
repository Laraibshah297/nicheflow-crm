import bcrypt from "bcryptjs";
import { signInSchema, signUpSchema, type SignUpInput } from "@/lib/validation/auth";
import { userRepository } from "@/server/repositories/user.repository";
import { LOGIN_LIMIT, RateLimiter, SIGNUP_LIMIT } from "./rate-limit.service";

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
