import bcrypt from "bcryptjs";
import { signInSchema, signUpSchema, type SignUpInput } from "@/lib/validation/auth";
import { userRepository } from "@/server/repositories/user.repository";

export class EmailTakenError extends Error {
  readonly code = "CONFLICT";
  constructor() {
    super("An account with this email already exists.");
  }
}

const BCRYPT_COST = 12;
// Compared against when the user doesn't exist, so response time doesn't reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync("nicheflow-timing-guard", BCRYPT_COST);

export const AuthService = {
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
