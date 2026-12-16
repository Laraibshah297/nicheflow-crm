import { buildDigest, digestPeriod, digestWindows, type DigestPeriod } from "@/lib/digest";
import { isEmailAddress } from "@/lib/email";
import { readPrefs } from "@/lib/notifications";
import { hasRole } from "@/lib/rbac";
import { digestRepository } from "@/server/repositories/digest.repository";
import { emailRepository } from "@/server/repositories/email.repository";
import { withTransaction } from "@/server/repositories/transaction";
import type { Terminology } from "@/types/blueprint";
import type { ServiceContext } from "@/types/context";
import { RateLimiter } from "./rate-limit.service";
import { ValidationError } from "./errors";

type TenantRow = NonNullable<Awaited<ReturnType<typeof digestRepository.tenant>>>;
type MemberRow = Awaited<ReturnType<typeof digestRepository.members>>[number];

async function compose(tenant: TenantRow, member: MemberRow, period: DigestPeriod, now: Date) {
  const w = digestWindows(period, tenant.timezone);
  const [personal, workspace] = await Promise.all([
    digestRepository.personal(tenant.id, member.id, w),
    hasRole(member.role, "MANAGER") ? digestRepository.workspace(tenant.id, w.prevFrom, w.prevTo) : Promise.resolve(null),
  ]);
  return buildDigest({
    data: { ...personal, workspace },
    period,
    tenant,
    terms: tenant.terminology as unknown as Terminology,
    recipientName: member.user.name,
    now,
  });
}

export const DIGEST_PREVIEW_LIMIT = { perMember: 5, windowMs: 60 * 60_000 };

/**
 * Digest emails (docs/02 §6f): per member, daily or weekly (Mondays) from 07:00 workspace time.
 * `runDue` is idempotent: each period is claimed on the membership (`digestSentKey`) in the same
 * transaction that queues the email, so overlapping cron runs send it once. Empty digests are
 * claimed but not sent.
 */
export const DigestService = {
  async runDue(now = new Date(), opts: { tenantIds?: string[] } = {}) {
    let sent = 0;
    let skippedEmpty = 0;
    let failed = 0;
    const tenants = (await digestRepository.liveTenants()).filter((t) => !opts.tenantIds || opts.tenantIds.includes(t.id));
    for (const tenant of tenants) {
      // Cheap exit before 07:00 local: no member can be due.
      if (!digestPeriod("daily", now, tenant.timezone)) continue;
      for (const member of await digestRepository.members(tenant.id)) {
        const period = digestPeriod(readPrefs(member.notificationPrefs).digest, now, tenant.timezone);
        if (!period || member.digestSentKey === period.key || !isEmailAddress(member.user.email)) continue;
        try {
          const r = await withTransaction(async (tx) => {
            if (!(await digestRepository.claim(tx, tenant.id, member.id, period.key))) return "taken";
            const built = await compose(tenant, member, period, now);
            if (built.empty) return "empty";
            await emailRepository.enqueue(tx, tenant.id, { kind: `digest.${period.frequency}`, to: member.user.email, ...built.content });
            return "sent";
          });
          if (r === "sent") sent++;
          else if (r === "empty") skippedEmpty++;
        } catch (e) {
          failed++;
          console.error("[digest] failed", { tenantId: tenant.id, membershipId: member.id }, e);
        }
      }
    }
    return { sent, skippedEmpty, failed };
  },

  /**
   * "Email me a digest now" from the notifications page: the member's current period (daily when
   * digests are off), sent even when empty, without touching the schedule. 5 per hour.
   */
  async sendNow(ctx: ServiceContext, now = new Date()) {
    if (!(await RateLimiter.hit(`digest-preview:${ctx.membershipId}`, DIGEST_PREVIEW_LIMIT.perMember, DIGEST_PREVIEW_LIMIT.windowMs, now.getTime())).ok) {
      throw new ValidationError("You've asked for several digests already. Try again in an hour.");
    }
    const [tenant, [member]] = await Promise.all([digestRepository.tenant(ctx.tenantId), digestRepository.members(ctx.tenantId, ctx.membershipId)]);
    if (!tenant || !member) throw new ValidationError("This workspace is no longer available.");
    if (!isEmailAddress(member.user.email)) throw new ValidationError("Your account has no valid email address.");
    const freq = readPrefs(member.notificationPrefs).digest;
    const period = digestPeriod(freq === "off" ? "daily" : freq, now, tenant.timezone, true);
    if (!period) throw new ValidationError("Digests are off.");
    const built = await compose(tenant, member, period, now);
    await withTransaction((tx) => emailRepository.enqueue(tx, tenant.id, { kind: `digest.${period.frequency}`, to: member.user.email, ...built.content }));
    return { to: member.user.email, frequency: period.frequency, empty: built.empty };
  },
};
