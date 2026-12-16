"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { markNotificationsReadAction } from "@/server/actions/notification.actions";

type Item = { id: string; type: string; title: string; body: string | null; path: string | null; read: boolean; createdAt: string };
type Feed = { unread: number; items: Item[] };

/**
 * Bell + dropdown with the latest 10 notifications. Polls every minute while the tab is visible
 * and refetches on focus; the full list and email preferences live at /w/[slug]/notifications.
 */
export function NotificationBell({ className, align = "left" }: { className?: string; align?: "left" | "right" }) {
  const { workspace } = useNiche();
  const router = useRouter();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const key = ["notifications", workspace.slug];

  const { data, isError } = useQuery<Feed>({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/w/${workspace.slug}/notifications?limit=10`, { signal, cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      return res.json() as Promise<Feed>;
    },
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });

  useEffect(() => {
    if (!open) return;
    void qc.invalidateQueries({ queryKey: key });
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        root.current?.querySelector<HTMLButtonElement>("button[aria-controls]")?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const unread = data?.unread ?? 0;

  async function markRead(ids?: string[]) {
    qc.setQueryData<Feed>(key, (d) =>
      d ? { unread: ids ? Math.max(0, d.unread - d.items.filter((i) => !i.read && ids.includes(i.id)).length) : 0, items: d.items.map((i) => (!ids || ids.includes(i.id) ? { ...i, read: true } : i)) } : d,
    );
    await markNotificationsReadAction(workspace.slug, ids);
    void qc.invalidateQueries({ queryKey: key });
  }

  function openItem(i: Item) {
    setOpen(false);
    if (!i.read) void markRead([i.id]);
    if (i.path) router.push(i.path);
  }

  return (
    <div ref={root} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        className="relative flex size-9 items-center justify-center rounded-md border bg-background/50 text-muted-foreground hover:bg-secondary hover:text-foreground"
        data-bell
      >
        <Bell className="size-4" aria-hidden />
        {unread > 0 && (
          <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] font-semibold leading-5 text-primary-foreground" data-unread={unread} aria-hidden>
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Notifications"
          className={cn(
            "fixed inset-x-3 top-16 z-50 max-h-[70dvh] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl",
            "sm:absolute sm:inset-x-auto sm:top-11 sm:w-96",
            align === "left" ? "sm:left-0" : "sm:right-0",
          )}
          data-bell-panel
        >
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <p className="font-display text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button type="button" onClick={() => void markRead()} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                <CheckCheck className="size-3.5" aria-hidden /> Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-[calc(70dvh-6rem)] overflow-y-auto">
            {isError && <li className="px-4 py-6 text-center text-sm text-muted-foreground">Couldn&apos;t load notifications.</li>}
            {data && data.items.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">You&apos;re all caught up.</li>}
            {data?.items.map((i) => (
              <li key={i.id} className="border-b last:border-b-0">
                <button type="button" onClick={() => openItem(i)} className="flex w-full gap-3 px-4 py-3 text-left hover:bg-secondary" data-notification={i.id}>
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", i.read ? "bg-transparent" : "bg-primary")} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-sm", !i.read && "font-medium")}>
                      {i.title}
                      {!i.read && <span className="sr-only"> (unread)</span>}
                    </span>
                    {i.body && <span className="block truncate text-xs text-muted-foreground">{i.body}</span>}
                    <span className="block text-xs text-muted-foreground">{relativeTime(i.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Link href={`/w/${workspace.slug}/notifications`} onClick={() => setOpen(false)} className="block border-t px-4 py-2.5 text-center text-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
            View all &amp; email settings
          </Link>
        </div>
      )}
    </div>
  );
}
