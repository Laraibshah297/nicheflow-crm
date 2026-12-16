import { ExportButton } from "@/components/crm/export-button";
import type { Metadata } from "next";
import { TaskDrawer } from "@/components/tasks/task-drawer";
import { TaskList } from "@/components/tasks/task-list";
import { TasksToolbar } from "@/components/tasks/tasks-toolbar";
import { can } from "@/lib/rbac";
import { createTranslator } from "@/lib/terminology";
import { requireTenant } from "@/server/auth/context";
import { TaskService } from "@/server/services/task.service";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: ctx.terminology.task.plural };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Tasks. URL: ?view=open|done, ?assignee=me|all|<membershipId>, ?open=<id>, ?new=1. */
export default async function TasksPage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const sp = await searchParams;
  const t = createTranslator(ctx.terminology);
  const openId = one(sp.open);
  const [list, detail] = await Promise.all([
    TaskService.list(ctx, { view: one(sp.view), assignee: one(sp.assignee) }),
    openId ? TaskService.detail(ctx, openId) : Promise.resolve(null),
  ]);

  const base = `/w/${ctx.slug}/tasks`;
  const hrefFor: Record<string, string> = {};
  for (const g of list.groups) {
    for (const task of g.tasks) {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && k !== "new") p.set(k, v);
      p.set("open", task.id);
      hrefFor[task.id] = `${base}?${p}`;
    }
  }
  const plural = t("task.plural", { case: "lower" });

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">{t("task.plural")}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {list.status === "open"
              ? `${list.total} open ${list.total === 1 ? t("task.singular", { case: "lower" }) : plural}${list.overdue ? ` · ${list.overdue} overdue` : ""}`
              : `${list.total} recently completed`}
            {" · "}times in {ctx.timezone}
          </p>
        </div>
        {can(ctx.role, "records.export") && list.total > 0 && <ExportButton slug={ctx.slug} resource="tasks" params={{ view: list.status, assignee: list.assignee }} />}
      </div>
      <TasksToolbar view={list.status} assignee={list.assignee} canSeeOthers />
      <TaskList groups={list.groups} hrefFor={hrefFor} showAssignee={list.assignee !== "me"} />
      <TaskDrawer
        mode={
          detail
            ? { kind: "view", task: detail, canDelete: can(ctx.role, "records.delete") || detail.assignee?.id === ctx.membershipId }
            : one(sp.new) === "1"
              ? { kind: "new" }
              : null
        }
      />
    </div>
  );
}
