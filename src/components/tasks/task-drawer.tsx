"use client";

import { CheckCircle2, Circle, Loader2, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Row, useDrawerUrl } from "@/components/crm/record-panels";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { dueLabel } from "@/lib/tasks";
import { setTaskCompletedAction } from "@/server/actions/record.actions";
import { deleteTaskAction } from "@/server/actions/task.actions";
import type { TaskView } from "@/server/services/task.service";
import { TaskForm } from "./task-form";

export type TaskDrawerMode = { kind: "view"; task: TaskView; canDelete: boolean } | { kind: "new" };

export function TaskDrawer({ mode }: { mode: TaskDrawerMode | null }) {
  const { t } = useNiche();
  const nav = useDrawerUrl();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [, startRefresh] = useTransition();
  const task = mode?.kind === "view" ? mode.task : null;
  const close = () => {
    setEditing(false);
    nav.close();
  };

  return (
    <Sheet
      open={mode !== null}
      onClose={close}
      title={mode?.kind === "new" ? t.action("new", "task") : editing && task ? `Edit ${t("task.singular", { case: "lower" })}` : (task?.title ?? "")}
      description={task && !editing ? (task.completedAt ? <Badge variant="secondary">Completed</Badge> : <Badge variant="outline">Open</Badge>) : undefined}
    >
      {mode?.kind === "new" && <TaskForm onCancel={close} onSaved={(id) => nav.open(id)} />}
      {task && editing && (
        <TaskForm
          key={task.id}
          initial={task}
          onCancel={() => setEditing(false)}
          onSaved={() => startRefresh(() => { router.refresh(); setEditing(false); })}
        />
      )}
      {task && !editing && <TaskDetails key={task.id} task={task} canDelete={mode?.kind === "view" && mode.canDelete} onEdit={() => setEditing(true)} onDeleted={close} />}
    </Sheet>
  );
}

function TaskDetails({ task, canDelete, onEdit, onDeleted }: { task: TaskView; canDelete: boolean; onEdit: () => void; onDeleted: () => void }) {
  const { t, workspace } = useNiche();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const w = `/w/${workspace.slug}`;
  const done = Boolean(task.completedAt);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) =>
    startTransition(async () => {
      setError(null);
      const res = await fn();
      if (!res.ok) return setError(res.error ?? "Something went wrong.");
      if (after) after();
      else router.refresh();
    });

  return (
    <div className="grid gap-5 p-5">
      <div className="flex flex-wrap gap-2">
        <Button variant={done ? "outline" : "default"} disabled={pending} onClick={() => run(() => setTaskCompletedAction(workspace.slug, task.id, !done))}>
          {done ? <Circle /> : <CheckCircle2 />} {done ? "Reopen" : "Mark complete"}
        </Button>
        <Button variant="outline" onClick={onEdit}><Pencil /> Edit</Button>
      </div>
      <dl className="grid grid-cols-2 gap-4">
        <Row label="Due" value={<span className={task.when === "overdue" ? "text-destructive" : undefined}>{dueLabel(task.dueAt, task.dueAllDay, workspace.timezone)}</span>} />
        <Row label="Priority" value={task.priority === "HIGH" ? "High" : task.priority === "LOW" ? "Low" : "Medium"} />
        <Row label="Assigned to" value={task.assignee?.name ?? "Unassigned"} />
        <Row
          label={t("entity.singular")}
          value={task.entity ? <Link className="underline-offset-4 hover:underline" href={`${w}/entities?open=${task.entity.id}`}>{task.entity.name}</Link> : "—"}
        />
        {task.deal && (
          <Row
            label={t("deal.singular")}
            value={<Link className="underline-offset-4 hover:underline" href={`${w}/pipeline?pipeline=${task.deal.pipelineKey}&open=${task.deal.id}`}>{task.deal.title}</Link>}
          />
        )}
      </dl>
      {task.description && <p className="whitespace-pre-wrap rounded-md border bg-card p-3 text-sm">{task.description}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {canDelete && (
        <div className="flex items-center gap-2 border-t pt-4">
          {confirmDelete ? (
            <>
              <span className="text-sm">Delete this {t("task.singular", { case: "lower" })}?</span>
              <Button variant="destructive" size="sm" disabled={pending} onClick={() => run(() => deleteTaskAction(workspace.slug, task.id), onDeleted)}>
                {pending && <Loader2 className="animate-spin" />} Delete
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>Keep</Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 /> Delete</Button>
          )}
        </div>
      )}
    </div>
  );
}
