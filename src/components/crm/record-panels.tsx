"use client";

import { ArrowRightLeft, CheckCircle2, Circle, Loader2, Mail, MessageSquare, Phone, Plus, Receipt, Settings2, Users } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { dueStatus, formatDate, formatFieldValue, relativeTime } from "@/lib/format";
import { dueLabel, taskDue } from "@/lib/tasks";
import { cn } from "@/lib/utils";
import { createTaskAction, logActivityAction, setTaskCompletedAction } from "@/server/actions/record.actions";
import type { FieldTarget } from "@/types/blueprint";

/**
 * Building blocks shared by the entity and deal drawers: URL-driven open/close, custom-field
 * details, the activity timeline and the tasks list.
 */

/** Keeps the page's filters when opening/closing a drawer. */
export function useDrawerUrl() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const hrefWith = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v === null) p.delete(k); else p.set(k, v); }
    const s = p.toString();
    return s ? `${pathname}?${s}` : pathname;
  };
  return {
    hrefWith,
    close: () => router.push(hrefWith({ open: null, new: null, stage: null, entity: null }), { scroll: false }),
    open: (id: string) => router.push(hrefWith({ open: id, new: null, stage: null, entity: null }), { scroll: false }),
    refresh: () => router.refresh(),
  };
}

export function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{value}</dd>
    </div>
  );
}

/** Custom field values grouped by section, with overdue/soon highlighting for dates. */
export function CustomFieldDetails({ target, data }: { target: FieldTarget; data: Record<string, unknown> }) {
  const { t, fieldsFor, workspace } = useNiche();
  const fmt = { currency: workspace.currency, timezone: workspace.timezone };
  const fields = fieldsFor(target);
  const sections = new Map<string, typeof fields>();
  for (const f of fields) sections.set(f.section ?? "Details", [...(sections.get(f.section ?? "Details") ?? []), f]);
  const term = target === "DEAL" ? "deal.singular" : "entity.singular";

  if (fields.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Settings2 className="size-4" /> No custom {t(term, { case: "lower" })} fields yet — admins can add them in Settings.
      </p>
    );
  }
  return (
    <>
      {[...sections].map(([section, list]) => (
        <section key={section}>
          <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{section}</h3>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            {list.map((f) => {
              const v = data[f.key];
              const due = f.type === "date" ? dueStatus(v) : null;
              const missing = f.required && (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0));
              return (
                <Row
                  key={f.key}
                  label={f.label}
                  value={
                    missing ? (
                      <span className="text-amber-500">Missing</span>
                    ) : (
                      <span className={cn(due === "overdue" && "text-destructive", due === "soon" && "text-amber-500")}>
                        {formatFieldValue(f.type, v, fmt)}
                        {due === "overdue" && <span className="ml-1 text-xs">(overdue)</span>}
                      </span>
                    )
                  }
                />
              );
            })}
          </dl>
        </section>
      ))}
    </>
  );
}

export type TimelineItem = {
  id: string;
  type: "NOTE" | "CALL" | "EMAIL" | "MEETING" | "STAGE_CHANGE" | "SYSTEM";
  body: string | null;
  occurredAt: Date | string;
  author: string | null;
  dealTitle: string | null;
};

const ACTIVITY_ICON = { NOTE: MessageSquare, CALL: Phone, EMAIL: Mail, MEETING: Users, STAGE_CHANGE: ArrowRightLeft, SYSTEM: Circle } as const;

export function TimelinePanel({
  activities,
  link,
  onChanged,
}: {
  activities: TimelineItem[];
  link: { entityId?: string; dealId?: string };
  onChanged?: () => void;
}) {
  const { workspace } = useNiche();
  const nav = useDrawerUrl();
  const [type, setType] = useState<"NOTE" | "CALL" | "EMAIL" | "MEETING">("NOTE");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await logActivityAction(workspace.slug, { type, body, ...link });
      if (!res.ok) return setError(res.error);
      setBody("");
      nav.refresh();
      onChanged?.();
    });
  }

  return (
    <div className="grid gap-5">
      <form onSubmit={submit} className="grid gap-2 rounded-lg border bg-card p-3">
        <label htmlFor="activity-body" className="sr-only">Log an activity</label>
        <Textarea id="activity-body" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Log a note, call outcome, email…" className="min-h-16" />
        <div className="flex items-center gap-2">
          <NativeSelect aria-label="Activity type" value={type} onChange={(e) => setType(e.target.value as typeof type)} className="h-8 w-32">
            <option value="NOTE">Note</option>
            <option value="CALL">Call</option>
            <option value="EMAIL">Email</option>
            <option value="MEETING">Meeting</option>
          </NativeSelect>
          {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
          <Button size="sm" className="ml-auto" disabled={pending || !body.trim()}>
            {pending && <Loader2 className="animate-spin" />} Log
          </Button>
        </div>
      </form>
      <ol className="relative grid gap-4 border-l pl-5">
        {activities.map((a) => {
          const Icon = ACTIVITY_ICON[a.type];
          return (
            <li key={a.id} className="relative">
              <span className="absolute -left-[31px] grid size-5 place-items-center rounded-full border bg-background">
                <Icon className="size-3 text-muted-foreground" aria-hidden />
              </span>
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{a.author ?? "System"}</span> · {a.type.replace("_", " ").toLowerCase()}
                {a.dealTitle && <> · {a.dealTitle}</>} ·{" "}
                <time dateTime={new Date(a.occurredAt).toISOString()} title={formatDate(a.occurredAt, workspace, true)}>{relativeTime(a.occurredAt)}</time>
              </p>
              {a.body && <p className="mt-1 whitespace-pre-wrap text-sm">{a.body}</p>}
            </li>
          );
        })}
        {activities.length === 0 && <li className="text-sm text-muted-foreground">No activity yet.</li>}
      </ol>
    </div>
  );
}

export type TaskItem = {
  id: string;
  title: string;
  dueAt: Date | string | null;
  dueAllDay: boolean;
  completedAt: Date | string | null;
  priority: "LOW" | "MEDIUM" | "HIGH";
  assignee: string | null;
};

export function TasksPanel({
  tasks,
  link,
  onChanged,
}: {
  tasks: TaskItem[];
  link: { entityId?: string; dealId?: string };
  onChanged?: () => void;
}) {
  const { t, workspace, config } = useNiche();
  const nav = useDrawerUrl();
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await createTaskAction(workspace.slug, { title, dueAt, dueTime, assigneeId, ...link });
      if (!res.ok) return setError(res.fieldErrors?.title?.[0] ?? res.fieldErrors?.dueAt?.[0] ?? res.error);
      setTitle("");
      setDueAt("");
      setDueTime("");
      nav.refresh();
      onChanged?.();
    });
  }
  function toggle(id: string, completed: boolean) {
    startTransition(async () => {
      const res = await setTaskCompletedAction(workspace.slug, id, completed);
      if (!res.ok) return setError(res.error);
      nav.refresh();
      onChanged?.();
    });
  }

  return (
    <div className="grid gap-4">
      <form onSubmit={add} className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-[1fr_auto_auto_auto_auto]">
        <label htmlFor="task-title" className="sr-only">{t.action("new", "task")}</label>
        <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${t.action("add", "task")}…`} />
        <Input aria-label="Due date" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="sm:w-40" />
        <Input aria-label="Due time (optional)" type="time" step={300} value={dueTime} onChange={(e) => setDueTime(e.target.value)} className="sm:w-28" />
        <NativeSelect aria-label="Assignee" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className="sm:w-36">
          <option value="">Me</option>
          {config.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </NativeSelect>
        <Button disabled={pending || !title.trim()}><Plus /> Add</Button>
        {error && <p role="alert" className="text-xs text-destructive sm:col-span-5">{error}</p>}
      </form>
      <ul className="grid gap-1">
        {tasks.map((task) => {
          const done = Boolean(task.completedAt);
          const overdue = !done && taskDue(task.dueAt, task.dueAllDay, workspace.timezone).when === "overdue";
          return (
            <li key={task.id} className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-secondary/60">
              <button
                type="button"
                onClick={() => toggle(task.id, !done)}
                aria-label={done ? `Reopen "${task.title}"` : `Complete "${task.title}"`}
                aria-pressed={done}
                disabled={pending}
                className="text-muted-foreground hover:text-primary"
              >
                {done ? <CheckCircle2 className="size-5 text-primary" /> : <Circle className="size-5" />}
              </button>
              <span className={cn("flex-1 text-sm", done && "text-muted-foreground line-through")}>{task.title}</span>
              {task.priority === "HIGH" && !done && <Badge variant="outline" className="text-destructive">High</Badge>}
              <span className={cn("text-xs text-muted-foreground", overdue && "text-destructive")}>
                {dueLabel(task.dueAt, task.dueAllDay, workspace.timezone)}
              </span>
              <span className="hidden w-24 truncate text-right text-xs text-muted-foreground sm:block">{task.assignee}</span>
            </li>
          );
        })}
        {tasks.length === 0 && <li className="text-sm text-muted-foreground">{t.empty("task")}.</li>}
      </ul>
    </div>
  );
}

export function LinkedSection({ icon: Icon, title, empty, children }: { icon: typeof Receipt; title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section>
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Icon className="size-4 text-muted-foreground" /> {title}</h3>
      {children.length ? <ul className="divide-y">{children}</ul> : <p className="py-2 text-sm text-muted-foreground">{empty}.</p>}
    </section>
  );
}
