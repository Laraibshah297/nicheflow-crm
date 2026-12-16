import { can, ForbiddenError } from "@/lib/rbac";
import { emailMode, fromAddress } from "@/server/email/transport";
import { emailRepository } from "@/server/repositories/email.repository";
import type { ServiceContext } from "@/types/context";

/** Settings → General "Email delivery" (ADMIN+): how mail is sent and the latest 20 messages. */
export const EmailService = {
  async overview(ctx: ServiceContext) {
    if (!can(ctx.role, "settings.general")) throw new ForbiddenError();
    const rows = await emailRepository.recent(ctx.tenantId, 20);
    return {
      mode: emailMode(),
      from: fromAddress(),
      recent: rows.map((m) => ({
        id: m.id, kind: m.kind, to: m.to, subject: m.subject, status: m.status, attempt: m.attempt,
        sentAt: m.sentAt?.toISOString() ?? null, error: m.lastError, createdAt: m.createdAt.toISOString(),
      })),
    };
  },
};
