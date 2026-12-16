"use client";

import { AlertCircle, CheckCircle2, Circle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { dueLabel } from "@/lib/tasks";
import { cn } from "@/lib/utils";
import { setTaskCompletedAction } from "@/server/actions/record.actions";
import type { TaskView } from "@/server/services/task.service";

type Group = { key: string; label: string; tasks: TaskView[] };

/** Grouped task list. Toggling is optimistic; the server refresh settles the final grouping. */
export function TaskList({ groups, hrefFor, showAssignee }: { groups: Group[]; hrefFor: Record<string, string>; showAssignee: boolean }) {
  const { t, workspace } = useNiche();
  const router = useRouter();
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle(task: TaskView) {
    const next = !task.completedAt;
    setFlipped((s) => new Set(s).add(task.id));
    startTransition(async () => {
      const res = await setTaskCompletedAction(workspace.slug, task.id, next);
      if (!res.ok) setError(res.error);
      router.refresh();
      setFlipped((s) => { const n = new Set(s); n.delete(task.id); return n; });
    });
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`grp-${g.key}`} className="grid grid-cols-1 gap-1">
          <h2 id={`grp-${g.key}`} className={cn("flex items-center gap-2 text-sm font-semibold", g.key === "overdue" && "text-destructive")}>
            {g.key === "overdue" && <AlertCircle className="size-4" aria-hidden />}
            {g.label} <span className="font-normal text-muted-foreground tabular-nums">{g.tasks.length}</span>
          </h2>
          <ul className="divide-y rounded-lg border bg-card" data-group={g.key}>
            {g.tasks.map((task) => {
              const done = Boolean(task.completedAt) !== flipped.has(task.id);
              const link = task.deal ?? task.entity;
              return (
                <li key={task.id} className="flex items-center gap-3 px-3 py-2.5" data-task={task.id}>
                  <button
                    type="button"
                    onClick={() => toggle(task)}
                    disabled={pending && flipped.has(task.id)}
                    aria-label={done ? `Reopen "${task.title}"` : `Complete "${task.title}"`}
                    aria-pressed={done}
                    className="shrink-0 text-muted-foreground hover:text-primary"
                  >
                    {done ? <CheckCircle2 className="size-5 text-primary" /> : <Circle className="size-5" />}
                  </button>
                  <Link href={hrefFor[task.id] ?? "#"} scroll={false} className="min-w-0 flex-1 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
                    <span className={cn("block truncate text-sm", done && "text-muted-foreground line-through")}>{task.title}</span>
                    {link && <span className="block truncate text-xs text-muted-foreground">{"title" in link ? link.title : link.name}</span>}
                  </Link>
                  {task.priority === "HIGH" && !done && <Badge variant="outline" className="hidden text-destructive sm:inline-flex">High</Badge>}
                  {showAssignee && <span className="hidden w-28 truncate text-right text-xs text-muted-foreground md:block">{task.assignee?.name ?? "Unassigned"}</span>}
                  <span className={cn("w-24 shrink-0 text-right text-xs tabular-nums text-muted-foreground sm:w-32", task.when === "overdue" && !done && "text-destructive", task.when === "today" && "text-foreground")}>
                    {done && task.completedAt ? `Done ${dueLabel(task.completedAt, false, workspace.timezone).replace(/ \d\d:\d\d$/, "")}` : dueLabel(task.dueAt, task.dueAllDay, workspace.timezone)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {groups.length === 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-dashed p-8 text-sm text-muted-foreground">
          <CheckCircle2 className="size-4 text-primary" /> {t.empty("task")}.
        </p>
      )}
    </div>
  );
}
