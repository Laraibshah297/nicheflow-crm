"use client";

import { Loader2, RotateCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { purgeFromTrashAction, restoreFromTrashAction } from "@/server/actions/trash.actions";

/** Restore / Delete forever for one Trash row. Errors (e.g. "restore the record first") show inline. */
export function TrashRowActions({ type, id, title, canPurge, blocked }: { type: string; id: string; title: string; canPurge: boolean; blocked: boolean }) {
  const { workspace } = useNiche();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<"restore" | "purge" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (kind: "restore" | "purge") => {
    setError(null);
    setBusy(kind);
    start(async () => {
      const r = kind === "restore" ? await restoreFromTrashAction(workspace.slug, type, id) : await purgeFromTrashAction(workspace.slug, type, id);
      setBusy(null);
      setConfirming(false);
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  };

  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {confirming ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={pending}>Keep</Button>
            <Button size="sm" variant="destructive" onClick={() => run("purge")} disabled={pending} aria-label={`Delete ${title} forever`}>
              {busy === "purge" ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete forever
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="outline" onClick={() => run("restore")} disabled={pending || blocked} aria-label={`Restore ${title}`} data-restore={id}>
              {busy === "restore" ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restore
            </Button>
            {canPurge && (
              <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} disabled={pending} aria-label={`Delete ${title} forever…`}>
                <Trash2 />
                <span className="sr-only sm:not-sr-only">Delete forever</span>
              </Button>
            )}
          </>
        )}
      </div>
      {error && <p role="alert" className="max-w-xs text-right text-xs text-destructive">{error}</p>}
    </div>
  );
}
