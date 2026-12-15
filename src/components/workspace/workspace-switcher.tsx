"use client";

import { Check, ChevronsUpDown, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { cn } from "@/lib/utils";
import { switchWorkspaceAction } from "@/server/actions/workspace.actions";
import type { WorkspaceSummary } from "@/server/services/workspace.service";

/** Disclosure menu listing the user's memberships. Remembers the choice in a cookie. */
export function WorkspaceSwitcher({ current, workspaces }: { current: WorkspaceSummary; workspaces: WorkspaceSummary[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function choose(slug: string) {
    setOpen(false);
    if (slug === current.slug) return;
    startTransition(async () => {
      const res = await switchWorkspaceAction(slug);
      if (res.ok) router.push(`/w/${res.data.slug}`);
    });
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        className="flex w-full items-center gap-2 rounded-md border bg-card px-3 py-2 text-left text-sm hover:bg-secondary"
      >
        <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded bg-primary text-xs font-bold text-primary-foreground">
          {current.name.charAt(0).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{current.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{current.role.toLowerCase()}</span>
        </span>
        <ChevronsUpDown className={cn("size-4 text-muted-foreground", pending && "animate-pulse")} aria-hidden />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 rounded-md border bg-popover p-1 shadow-lg">
          <ul className="max-h-72 overflow-auto">
            {workspaces.map((w) => (
              <li key={w.slug}>
                <button
                  type="button"
                  onClick={() => choose(w.slug)}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-secondary"
                >
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                  {w.slug === current.slug && <Check className="size-4 text-primary" aria-label="Current" />}
                </button>
              </li>
            ))}
          </ul>
          <Link href="/onboarding" className="mt-1 flex items-center gap-2 rounded border-t px-2 py-1.5 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
            <Plus className="size-4" aria-hidden /> New workspace
          </Link>
        </div>
      )}
    </div>
  );
}
