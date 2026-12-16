import type { Metadata } from "next";
import Link from "next/link";
import { DigestPrefsForm, MarkAllReadButton, NotificationPrefsForm } from "@/components/notifications/notification-prefs";
import { relativeTime } from "@/lib/format";
import { NOTIFICATION_TYPES, notificationLabel } from "@/lib/notifications";
import { hasRole } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { requireTenant } from "@/server/auth/context";
import { userRepository } from "@/server/repositories/user.repository";
import { NotificationService } from "@/server/services/notification.service";

export const metadata: Metadata = { title: "Notifications" };

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Everyone's own notifications (?filter=unread, ?cursor=) + personal email preferences. */
export default async function NotificationsPage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const sp = await searchParams;
  const unreadOnly = one(sp.filter) === "unread";
  const [feed, prefs, digest, user] = await Promise.all([
    NotificationService.list(ctx, { cursor: one(sp.cursor), unreadOnly }),
    NotificationService.prefs(ctx),
    NotificationService.digestFrequency(ctx),
    userRepository.findById(ctx.userId),
  ]);
  const base = `/w/${ctx.slug}/notifications`;

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">Notifications</h1>
          <p className="text-sm text-muted-foreground tabular-nums">{feed.unread ? `${feed.unread} unread` : "You're all caught up"}</p>
        </div>
        {feed.unread > 0 && <MarkAllReadButton slug={ctx.slug} />}
      </div>

      <nav aria-label="Filter" className="flex gap-2 text-sm">
        {[
          { label: "All", href: base, active: !unreadOnly },
          { label: "Unread", href: `${base}?filter=unread`, active: unreadOnly },
        ].map((f) => (
          <Link key={f.label} href={f.href} aria-current={f.active ? "page" : undefined} className={cn("rounded-full border px-3 py-1", f.active ? "border-primary bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-secondary")}>
            {f.label}
          </Link>
        ))}
      </nav>

      <ul className="divide-y rounded-lg border" data-notification-list>
        {feed.items.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">{unreadOnly ? "No unread notifications." : "Nothing yet. Assignments and due reminders show up here."}</li>}
        {feed.items.map((n) => (
          <li key={n.id} className="flex gap-3 px-4 py-3" data-notification={n.id}>
            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")} aria-hidden />
            <div className="min-w-0 flex-1">
              {n.path ? (
                <Link href={n.path} className={cn("text-sm hover:underline", !n.read && "font-medium")}>{n.title}</Link>
              ) : (
                <p className={cn("text-sm", !n.read && "font-medium")}>{n.title}</p>
              )}
              {!n.read && <span className="sr-only"> (unread)</span>}
              {n.body && <p className="text-sm text-muted-foreground">{n.body}</p>}
              <p className="text-xs text-muted-foreground">
                <time dateTime={n.createdAt} title={new Date(n.createdAt).toLocaleString("en", { timeZone: ctx.timezone })}>{relativeTime(n.createdAt)}</time>
              </p>
            </div>
          </li>
        ))}
      </ul>
      {(one(sp.cursor) || feed.nextCursor) && (
        <div className="flex justify-between text-sm">
          {one(sp.cursor) ? <Link href={unreadOnly ? `${base}?filter=unread` : base} className="underline">Newest</Link> : <span />}
          {feed.nextCursor && <Link href={`${base}?${new URLSearchParams({ ...(unreadOnly ? { filter: "unread" } : {}), cursor: feed.nextCursor })}`} className="underline">Older</Link>}
        </div>
      )}

      <NotificationPrefsForm
        slug={ctx.slug}
        email={user?.email ?? ""}
        options={NOTIFICATION_TYPES.map((type) => ({ type, label: notificationLabel(type, ctx.terminology) }))}
        initial={prefs}
      />
      <DigestPrefsForm slug={ctx.slug} initial={digest} timezone={ctx.timezone} managerView={hasRole(ctx.role, "MANAGER")} />
    </div>
  );
}
