import { accountRepository } from "@/server/repositories/account.repository";
import { PlanService } from "./plan.service";

export class NotOperatorError extends Error {
  readonly code = "NOT_FOUND";
  constructor() {
    super("Page not found.");
  }
}

/** `PLATFORM_ADMIN_EMAILS`: comma-separated, case-insensitive. Empty = nobody. */
export function operatorEmails(env: Record<string, string | undefined> = process.env) {
  return (env.PLATFORM_ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * The people who run this NicheFlow installation (docs/02 §6k). Access needs a listed, verified
 * email; in production the account must also have two-factor on. Anyone else gets a 404.
 */
export const OperatorService = {
  async access(userId: string, env: Record<string, string | undefined> = process.env) {
    const u = await accountRepository.profile(userId);
    if (!u || !u.emailVerified || !operatorEmails(env).includes(u.email.toLowerCase())) return { ok: false as const, reason: "none" as const };
    if (env.NODE_ENV === "production" && !u.totpEnabledAt) return { ok: false as const, reason: "2fa" as const, email: u.email };
    return { ok: true as const, email: u.email };
  },

  async require(userId: string) {
    const a = await OperatorService.access(userId);
    if (!a.ok) throw new NotOperatorError();
    return a.email;
  },

  async workspaces(userId: string, query: string) {
    await OperatorService.require(userId);
    return PlanService.adminList(query);
  },

  async setPlan(userId: string, slug: string, raw: unknown) {
    const email = await OperatorService.require(userId);
    return PlanService.setPlan(email, slug, raw);
  },
};
