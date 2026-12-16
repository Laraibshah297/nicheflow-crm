"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useDrawerUrl } from "@/components/crm/record-panels";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { createTaskAction } from "@/server/actions/record.actions";

/** Open/Done tabs, assignee filter (URL-driven) and a one-line quick add. */
export function TasksToolbar({ view, assignee, canSeeOthers }: { view: "open" | "done"; assignee: string; canSeeOthers: boolean }) {
  const { t, workspace, config } = useNiche();
  const nav = useDrawerUrl();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await createTaskAction(workspace.slug, { title, dueAt: date, dueTime: time });
      if (!res.ok) return setError(res.fieldErrors?.title?.[0] ?? res.fieldErrors?.dueAt?.[0] ?? res.error);
      setTitle("");
      setTime("");
      router.refresh();
    });
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Task status" className="flex rounded-md border p-0.5">
          {(["open", "done"] as const).map((v) => (
            <Link
              key={v}
              href={nav.hrefWith({ view: v === "open" ? null : v, open: null, new: null })}
              aria-current={view === v ? "page" : undefined}
              className={cn("rounded px-3 py-1 text-sm", view === v ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground")}
            >
              {v === "open" ? "Open" : "Completed"}
            </Link>
          ))}
        </nav>
        {canSeeOthers && (
          <NativeSelect
            aria-label="Assigned to"
            value={assignee}
            onChange={(e) => router.push(nav.hrefWith({ assignee: e.target.value === "me" ? null : e.target.value, open: null }), { scroll: false })}
            className="w-44"
          >
            <option value="me">Assigned to me</option>
            <option value="all">Everyone</option>
            {config.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </NativeSelect>
        )}
        <Button asChild variant="outline" className="ml-auto">
          <Link href={nav.hrefWith({ new: "1", open: null })} scroll={false}><Plus /> {t.action("new", "task")}</Link>
        </Button>
      </div>
      <form onSubmit={add} className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-[1fr_auto_auto_auto]">
        <label htmlFor="quick-task" className="sr-only">Quick add {t("task.singular", { case: "lower" })}</label>
        <Input id="quick-task" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${t.action("add", "task")}…`} />
        <Input aria-label="Due date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="sm:w-40" />
        <Input aria-label="Due time (optional)" type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} className="sm:w-28" />
        <Button disabled={pending || !title.trim()}><Plus /> Add</Button>
        {error && <p role="alert" className="text-xs text-destructive sm:col-span-4">{error}</p>}
      </form>
    </div>
  );
}
