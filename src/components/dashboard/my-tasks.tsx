"use client";

import { AlertCircle, CheckCircle2, Circle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { cn } from "@/lib/utils";
import { setTaskCompletedAction } from "@/server/actions/record.actions";
import type { MyTask } from "@/server/services/analytics.service";

const WHEN_LABEL = { overdue: "Overdue", today: "Today", soon: "" } as const;

/** "My tasks": overdue + due in the next 7 days, assigned to the signed-in member. */
export function MyTasks({ tasks }: { tasks: MyTask[] }) {
  const { t, workspace } = useNiche();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  function complete(id: string) {
    setDone((s) => new Set(s).add(id));
    startTransition(async () => {
      const res = await setTaskCompletedAction(workspace.slug, id, true);
      if (!res.ok) {
        setDone((s) => { const n = new Set(s); n.delete(id); return n; });
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  const visible = tasks.filter((x) => !done.has(x.id));
  const dateFmt = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

  return (
    <section aria-labelledby="my-tasks-title" className="grid content-start gap-3">
      <div className="flex items-baseline justify-between">
        <h2 id="my-tasks-title" className="font-semibold">My {t("task.plural", { case: "lower" })}</h2>
        <span className="text-xs text-muted-foreground">Overdue & next 7 days</span>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {visible.length === 0 ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-primary" /> You&apos;re all caught up.</p>
      ) : (
        <ul className="grid gap-1">
          {visible.map((task) => {
            const link = task.deal
              ? { href: `/w/${workspace.slug}/pipeline?pipeline=${task.deal.pipelineKey}&open=${task.deal.id}`, label: task.deal.title }
              : task.entity
                ? { href: `/w/${workspace.slug}/entities?open=${task.entity.id}`, label: task.entity.name }
                : null;
            return (
              <li key={task.id} className="flex items-start gap-3 rounded-md px-2 py-2 hover:bg-secondary/60">
                <button
                  type="button"
                  onClick={() => complete(task.id)}
                  disabled={pending}
                  aria-label={`Complete "${task.title}"`}
                  className="mt-0.5 text-muted-foreground hover:text-primary"
                >
                  <Circle className="size-4" />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{task.title}</p>
                  {link && <Link href={link.href} className="block truncate text-xs text-muted-foreground hover:text-foreground">{link.label}</Link>}
                </div>
                <span className={cn("flex shrink-0 items-center gap-1 text-xs text-muted-foreground", task.when === "overdue" && "text-destructive", task.when === "today" && "text-foreground")}>
                  {task.when === "overdue" && <AlertCircle className="size-3.5" aria-hidden />}
                  {WHEN_LABEL[task.when] || (task.dueDate ? dateFmt.format(new Date(`${task.dueDate}T00:00:00Z`)) : "")}
                  {task.dueTime && ` ${task.dueTime}`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
