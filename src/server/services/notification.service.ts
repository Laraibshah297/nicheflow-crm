import type { Prisma } from "@prisma/client";
import { appLink, isEmailAddress, renderEmail } from "@/lib/email";
import { emailEnabled, mergePrefs, NOTIFICATION_TYPES, notificationPrefsSchema, readPrefs, type NotificationType } from "@/lib/notifications";
import { emailRepository } from "@/server/repositories/email.repository";
import { notificationRepository } from "@/server/repositories/notification.repository";
import type { Tx } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";

export type NotifyInput = {
  tenantId: string;
  /** Who caused it; nobody is notified about their own action. null for the system (cron). */
  actorMembershipId: string | null;
  membershipId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  /** In-app path, e.g. `/w/acme/tasks?open=<id>`. */
  path: string;
  facts?: Array<[string, string]>;
  ctaLabel?: string;
};

export const NOTIFICATION_PAGE = 30;
export const NOTIFICATION_RETENTION_DAYS = 90;

/**
 * In-app notifications + their emails (docs/02 §6c). `notify` runs inside the caller's
 * transaction: the bell row and the queued email exist only if the change commits.
 */
export const NotificationService = {
  async notify(tx: Tx, n: NotifyInput): Promise<boolean> {
    if (!n.membershipId || n.membershipId === n.actorMembershipId) return false;
    const r = await notificationRepository.recipient(tx, n.tenantId, n.membershipId);
    if (!r) return false;
    await notificationRepository.create(tx, n.tenantId, { membershipId: r.id, type: n.type, title: n.title.slice(0, 200), body: n.body?.slice(0, 500) ?? null, path: n.path });
    if (emailEnabled(r.notificationPrefs, n.type) && isEmailAddress(r.user.email)) {
      const content = renderEmail(n.title, {
        eyebrow: r.tenant.name,
        heading: n.title,
        paragraphs: n.body ? [n.body] : [],
        facts: n.facts,
        cta: { label: n.ctaLabel ?? "Open in NicheFlow", url: appLink(n.path) },
        footer: `You're getting this because you're a member of ${r.tenant.name}. Choose which emails you get: ${appLink(`/w/${r.tenant.slug}/notifications`)}`,
      });
      await emailRepository.enqueue(tx, n.tenantId, { kind: n.type, to: r.user.email, ...content });
    }
    return true;
  },

  async list(ctx: ServiceContext, opts: { cursor?: string; limit?: number; unreadOnly?: boolean } = {}) {
    const limit = Math.min(Math.max(opts.limit ?? NOTIFICATION_PAGE, 1), 100);
    const [rows, unread] = await Promise.all([
      notificationRepository.list(ctx.tenantId, ctx.membershipId, { limit: limit + 1, cursor: opts.cursor?.slice(0, 40), unreadOnly: opts.unreadOnly }),
      notificationRepository.unreadCount(ctx.tenantId, ctx.membershipId),
    ]);
    const page = rows.slice(0, limit);
    return {
      unread,
      items: page.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, path: n.path, read: n.readAt !== null, createdAt: n.createdAt.toISOString() })),
      nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  },

  unreadCount(ctx: ServiceContext) {
    return notificationRepository.unreadCount(ctx.tenantId, ctx.membershipId);
  },

  /** `ids` omitted → all. Only ever the caller's own notifications. */
  async markRead(ctx: ServiceContext, ids?: string[]) {
    const clean = ids?.filter((i) => typeof i === "string" && i.length <= 40).slice(0, 100);
    const r = await notificationRepository.markRead(ctx.tenantId, ctx.membershipId, new Date(), clean);
    return { updated: r.count };
  },

  async prefs(ctx: ServiceContext) {
    const row = await notificationRepository.prefs(ctx.tenantId, ctx.membershipId);
    const p = readPrefs(row?.notificationPrefs);
    return Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t, p.email[t] !== false])) as Record<NotificationType, boolean>;
  },

  /** Every member may change their own email preferences. */
  async setPrefs(ctx: ServiceContext, raw: unknown) {
    const update = notificationPrefsSchema.parse(raw);
    const row = await notificationRepository.prefs(ctx.tenantId, ctx.membershipId);
    await notificationRepository.setPrefs(ctx.tenantId, ctx.membershipId, mergePrefs(row?.notificationPrefs, update) as unknown as Prisma.InputJsonValue);
  },

  async digestFrequency(ctx: ServiceContext) {
    return readPrefs((await notificationRepository.prefs(ctx.tenantId, ctx.membershipId))?.notificationPrefs).digest;
  },

  /** Daily cron: drop read notifications after 90 days. */
  async purgeOld(now = new Date()) {
    const r = await notificationRepository.purgeRead(new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 86_400_000));
    return r.count;
  },
};
