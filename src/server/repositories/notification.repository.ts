import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

const listSelect = { id: true, type: true, title: true, body: true, path: true, readAt: true, createdAt: true } as const;

export const notificationRepository = {
  create(tx: Tx, tenantId: string, data: { membershipId: string; type: string; title: string; body: string | null; path: string | null }) {
    return tx.notification.create({ data: { tenantId, ...data }, select: { id: true } });
  },

  /** The member to notify: prefs + email, only if they still belong to this (live) workspace. */
  recipient(tx: Tx, tenantId: string, membershipId: string) {
    return tx.membership.findFirst({
      where: { id: membershipId, tenantId, tenant: { deletedAt: null } },
      select: { id: true, notificationPrefs: true, user: { select: { email: true, name: true } }, tenant: { select: { name: true, slug: true, timezone: true } } },
    });
  },

  list(tenantId: string, membershipId: string, opts: { limit: number; cursor?: string; unreadOnly?: boolean }) {
    return prisma.notification.findMany({
      where: { tenantId, membershipId, ...(opts.unreadOnly ? { readAt: null } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: opts.limit,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
      select: listSelect,
    });
  },

  unreadCount(tenantId: string, membershipId: string) {
    return prisma.notification.count({ where: { tenantId, membershipId, readAt: null } });
  },

  /** `ids` omitted → mark everything read. Scoped to the member: one can never touch another's. */
  markRead(tenantId: string, membershipId: string, now: Date, ids?: string[]) {
    return prisma.notification.updateMany({
      where: { tenantId, membershipId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
      data: { readAt: now },
    });
  },

  prefs(tenantId: string, membershipId: string) {
    return prisma.membership.findFirst({ where: { id: membershipId, tenantId }, select: { notificationPrefs: true } });
  },

  setPrefs(tenantId: string, membershipId: string, prefs: Prisma.InputJsonValue) {
    return prisma.membership.updateMany({ where: { id: membershipId, tenantId }, data: { notificationPrefs: prefs } });
  },

  /** Daily cron: read notifications older than `before`. */
  purgeRead(before: Date) {
    return prisma.notification.deleteMany({ where: { readAt: { not: null }, createdAt: { lt: before } } });
  },
};
