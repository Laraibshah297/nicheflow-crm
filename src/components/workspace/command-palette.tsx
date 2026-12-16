"use client";

import {
  CalendarDays, CheckSquare, FileText, Kanban, LayoutDashboard, ListChecks, Loader2, Plus, Receipt, Search, Settings, Trash2, User, Users,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { hasRole } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import type { SearchHit } from "@/server/services/search.service";
import { NAV_ITEMS, type NavItem } from "./nav-items";

const OPEN_EVENT = "nicheflow:open-search";
const NAV_ICONS: Record<NavItem["icon"], LucideIcon> = { LayoutDashboard, Users, Kanban, CalendarDays, ListChecks, Receipt, Trash2, Settings };
const HIT_ICONS: Record<SearchHit["type"], LucideIcon> = { entity: User, deal: Kanban, invoice: Receipt, quote: FileText, booking: CalendarDays, task: CheckSquare };

type Item = { key: string; group: string; label: string; hint?: string; path: string; icon: LucideIcon };

/** Opens the palette from anywhere (sidebar button, mobile header). */
export function SearchTrigger({ className }: { className?: string }) {
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}
      className={cn("flex w-full items-center gap-2 rounded-md border bg-background/50 px-3 py-2 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground", className)}
      aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
    >
      <Search className="size-4" aria-hidden />
      <span className="flex-1 text-left">Search…</span>
      <kbd className="rounded border px-1.5 font-sans text-[10px]">{mac ? "⌘" : "Ctrl"} K</kbd>
    </button>
  );
}

/**
 * ⌘K / Ctrl+K command palette: go-to and create commands plus record search across the workspace
 * (`GET /api/w/:slug/search`). WAI-ARIA combobox with a grouped listbox; arrows move, Enter opens.
 */
export function CommandPalette() {
  const { t, workspace, role } = useNiche();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<{ query: string; hits: SearchHit[] }>({ query: "", hits: [] });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const base = `/w/${workspace.slug}`;

  // Open/close the native dialog.
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      inputRef.current?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  // Debounced search; stale responses are aborted.
  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) {
      setLoading(false);
      return;
    }
    const ctl = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/w/${workspace.slug}/search?q=${encodeURIComponent(term)}`, { signal: ctl.signal });
        if (!res.ok) throw new Error(String(res.status));
        setHits(await res.json());
        setFailed(false);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setFailed(true);
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [term, workspace.slug]);

  const commands = useMemo<Item[]>(() => {
    const nav = NAV_ITEMS.filter((i) => i.available && (!i.minRole || hasRole(role, i.minRole))).map((i) => ({
      key: `nav:${i.href}`,
      group: "Go to",
      label: "term" in i.label ? t(`${i.label.term}.plural`) : i.label.text,
      path: i.href,
      icon: NAV_ICONS[i.icon],
    }));
    const create: Item[] = [
      { key: "new:entity", label: t.action("new", "entity"), path: "/entities?new=1" },
      { key: "new:deal", label: t.action("new", "deal"), path: "/pipeline?new=1" },
      { key: "new:booking", label: t.action("new", "booking"), path: "/bookings?new=1" },
      { key: "new:task", label: t.action("new", "task"), path: "/tasks?new=1" },
      { key: "new:invoice", label: t.action("new", "invoice"), path: "/invoices?new=1" },
      { key: "new:quote", label: t.action("new", "quote"), path: "/invoices?tab=quotes&new=1" },
    ].map((c) => ({ ...c, group: "Create", icon: Plus }));
    return [...nav, ...create];
  }, [t, role]);

  const items = useMemo<Item[]>(() => {
    const needle = term.toLowerCase();
    const cmds = needle ? commands.filter((c) => c.label.toLowerCase().includes(needle)) : commands;
    const typeLabel: Record<SearchHit["type"], string> = {
      entity: t("entity.plural"), deal: t("deal.plural"), invoice: t("invoice.plural"), quote: t("quote.plural"), booking: t("booking.plural"), task: t("task.plural"),
    };
    const records = term.length >= 2 && hits.query === term.slice(0, 100)
      ? hits.hits.map((h) => ({ key: `${h.type}:${h.id}`, group: typeLabel[h.type], label: h.title, hint: h.subtitle, path: h.path, icon: HIT_ICONS[h.type] }))
      : [];
    return [...records, ...cmds];
  }, [commands, hits, term, t]);

  useEffect(() => setActive(0), [term, hits]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setHits({ query: "", hits: [] });
  }, []);

  const go = (item: Item | undefined) => {
    if (!item) return;
    close();
    router.push(base + item.path, { scroll: false });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Home" && e.ctrlKey) { e.preventDefault(); setActive(0); }
    else if (e.key === "End" && e.ctrlKey) { e.preventDefault(); setActive(items.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); go(items[active]); }
  };

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const groups = items.reduce<{ name: string; items: { item: Item; index: number }[] }[]>((acc, item, index) => {
    const g = acc.find((x) => x.name === item.group) ?? acc[acc.push({ name: item.group, items: [] }) - 1];
    g.items.push({ item, index });
    return acc;
  }, []);
  const searching = term.length >= 2;
  const noRecords = searching && !loading && !failed && hits.query === term && hits.hits.length === 0;

  return (
    <dialog
      ref={ref}
      aria-label="Search and commands"
      onCancel={(e) => { e.preventDefault(); close(); }}
      onClick={(e) => e.target === ref.current && close()}
      className="fixed inset-x-0 top-[12vh] mx-auto mt-0 w-[min(40rem,calc(100vw-2rem))] max-w-none overflow-hidden rounded-xl border bg-popover p-0 text-popover-foreground shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-[1px]"
    >
      <div className="flex items-center gap-2 border-b px-4">
        {loading ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden /> : <Search className="size-4 text-muted-foreground" aria-hidden />}
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={items.length ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          aria-label={`Search ${t("entity.plural", { case: "lower" })}, ${t("deal.plural", { case: "lower" })}, ${t("invoice.plural", { case: "lower" })}… or type a command`}
          placeholder={`Search ${t("entity.plural", { case: "lower" })}, ${t("deal.plural", { case: "lower" })}, ${t("invoice.plural", { case: "lower" })}…`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          autoComplete="off"
          spellCheck={false}
          className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
        <kbd className="rounded border px-1.5 text-[10px] text-muted-foreground">Esc</kbd>
      </div>

      <div id={listId} role="listbox" aria-label="Results" className="max-h-[min(60vh,28rem)] overflow-y-auto p-2">
        {groups.map((g) => (
          <div key={g.name} role="group" aria-labelledby={`${listId}-g-${g.name}`} className="mb-1">
            <div id={`${listId}-g-${g.name}`} className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">{g.name}</div>
            {g.items.map(({ item, index }) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.key}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  data-search-item={item.key}
                  onMouseMove={() => setActive(index)}
                  onClick={() => go(item)}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm", index === active && "bg-secondary")}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{item.label}</span>
                    {item.hint && <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
        {items.length === 0 && !loading && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No matches for “{term}”</p>}
      </div>
      <p className="sr-only" aria-live="polite">
        {failed ? "Search failed. Try again." : noRecords ? `No records match ${term}.` : searching && !loading ? `${hits.hits.length} records found.` : ""}
      </p>
      {failed && <p className="border-t px-4 py-2 text-xs text-destructive">Search failed. Check your connection and try again.</p>}
    </dialog>
  );
}
