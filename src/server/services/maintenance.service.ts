import { accountRepository } from "@/server/repositories/account.repository";
import { passwordResetRepository } from "@/server/repositories/password-reset.repository";
import { emailRepository } from "@/server/repositories/email.repository";
import { rateLimitRepository } from "@/server/repositories/rate-limit.repository";
import { NotificationService } from "./notification.service";

/** Sent/failed mail is kept 30 days (the bodies can hold personal data), then deleted. */
export const EMAIL_RETENTION_DAYS = 30;

/** Daily housekeeping (docs/06 §3) for tables that only grow. */
export const MaintenanceService = {
  async prune(now = new Date()) {
    const day = 86_400_000;
    const [emails, notifications, rateLimits, resetTokens, verifyTokens] = await Promise.all([
      emailRepository.purge(new Date(now.getTime() - EMAIL_RETENTION_DAYS * day)).then((r) => r.count),
      NotificationService.purgeOld(now),
      rateLimitRepository.purge(new Date(now.getTime() - day)).then((r) => r.count),
      passwordResetRepository.purge(new Date(now.getTime() - day)).then((r) => r.count),
      accountRepository.purgeVerifications(new Date(now.getTime() - day)).then((r) => r.count),
    ]);
    return { emails, notifications, rateLimits, resetTokens, verifyTokens };
  },
};
