"use client";

import {
  ArrowRightLeft, CalendarDays, CheckCircle2, Circle, Loader2, Mail, MessageSquare, Pencil, Phone, Plus, Receipt,
  Settings2, Trash2, Users,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet } from "@/components/ui/sheet";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { dueStatus, formatDate, formatFieldValue, formatMoney, relativeTime } from "@/lib/format";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { createTaskAction, deleteEntityAction, logActivityAction, setTaskCompletedAction } from "@/server/actions/record.actions";
import type { EntityDetail } from "@/server/services/entity.service";
import { EntityForm } from "./entity-form";

type Mode = { kind: "view"; entity: EntityDetail } | { kind: "new" };
type Tab = "details" | "timeline" | "tasks" | "linked";

/** Keeps the list's filters when opening/closing the drawer. */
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
    close: () => router.push(hrefWith({ open: null, new: null }), { scroll: false }),
    open: (id: string) => router.push(hrefWith({ open: id, new: null }), { scroll: false }),
    refresh: () => router.refresh(),
  };
}

export function EntityDrawer({ mode }: { mode: Mode | null }) {
  const { t } = useNiche();
  const nav = useDrawerUrl();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [, startRefresh] = useTransition();
  const entity = mode?.kind === "view" ? mode.entity : null;

  const title = mode?.kind === "new" ? t.action("new", "entity") : (entity?.name ?? "");
  return (
    <Sheet
      open={mode !== null}
      onClose={() => {
        setEditing(false);
        nav.close();
      }}
      title={editing && entity ? `Edit ${entity.name}` : title}
      description={
        entity && !editing ? (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {entity.phone && <a className="inline-flex items-center gap-1 hover:text-foreground" href={`tel:${entity.phone}`}><Phone className="size-3.5" />{entity.phone}</a>}
            {entity.email && <a className="inline-flex items-center gap-1 hover:text-foreground" href={`mailto:${entity.email}`}><Mail className="size-3.5" />{entity.email}</a>}
            {entity.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>)}
          </span>
        ) : undefined
      }
    >
      {mode?.kind === "new" && <EntityForm onCancel={nav.close} onSaved={(id) => nav.open(id)} />}
      {entity && editing && (
        <EntityForm
          initial={entity}
          onCancel={() => setEditing(false)}
          onSaved={() =>
            // Leave edit mode in the same transition as the refresh, so the view never shows stale values.
            startRefresh(() => {
              router.refresh();
              setEditing(false);
            })
          }
        />
      )}
      {entity && !editing && <EntityView key={entity.id} entity={entity} onEdit={() => setEditing(true)} />}
    </Sheet>
  );
}

function EntityView({ entity, onEdit }: { entity: EntityDetail; onEdit: () => void }) {
  const { t, role, workspace } = useNiche();
  const nav = useDrawerUrl();
  const [tab, setTab] = useState<Tab>("details");
  const [pending, startTransition] = useTransition();
  const openTasks = entity.tasks.filter((x) => !x.completedAt).length;

  function remove() {
    if (!confirm(`Delete ${entity.name}? It can be restored by an admin within 30 days.`)) return;
    startTransition(async () => {
      const res = await deleteEntityAction(workspace.slug, entity.id);
      if (res.ok) nav.close();
      else alert(res.error);
    });
  }

  return (
    <div>
      <div className="flex items-center gap-2 px-5 py-3">
        <Button size="sm" variant="outline" onClick={onEdit}><Pencil /> Edit</Button>
        {can(role, "records.delete") && (
          <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={remove} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">Owner: {entity.owner ?? "—"}</span>
      </div>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "details", label: "Details" },
          { key: "timeline", label: "Timeline", count: entity.activities.length },
          { key: "tasks", label: t("task.plural"), count: openTasks },
          { key: "linked", label: "Linked", count: entity.deals.length + entity.bookings.length + entity.invoices.length },
        ]}
      />
      <div role="tabpanel" className="p-5">
        {tab === "details" && <DetailsTab entity={entity} />}
        {tab === "timeline" && <TimelineTab entity={entity} />}
        {tab === "tasks" && <TasksTab entity={entity} />}
        {tab === "linked" && <LinkedTab entity={entity} fmt={{ currency: workspace.currency, timezone: workspace.timezone }} />}
      </div>
    </div>
  );
}

function DetailsTab({ entity }: { entity: EntityDetail }) {
  const { t, fieldsFor, workspace } = useNiche();
  const fmt = { currency: workspace.currency, timezone: workspace.timezone };
  const fields = fieldsFor("ENTITY");
  const sections = new Map<string, typeof fields>();
  for (const f of fields) sections.set(f.section ?? "Details", [...(sections.get(f.section ?? "Details") ?? []), f]);

  return (
    <div className="grid gap-6">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
        <Row label="Type" value={entity.kind === "PERSON" ? "Person" : "Organization"} />
        <Row label="Source" value={entity.source ?? "—"} />
        <Row label="Added" value={formatDate(entity.createdAt, fmt)} />
        <Row label="Updated" value={relativeTime(entity.updatedAt)} />
      </dl>
      {[...sections].map(([section, list]) => (
        <section key={section}>
          <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{section}</h3>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            {list.map((f) => {
              const v = entity.customData[f.key];
              const due = f.type === "date" ? dueStatus(v) : null;
              return (
                <Row
                  key={f.key}
                  label={f.label}
                  value={
                    <span className={cn(due === "overdue" && "text-destructive", due === "soon" && "text-amber-500")}>
                      {formatFieldValue(f.type, v, fmt)}
                      {due === "overdue" && <span className="ml-1 text-xs">(overdue)</span>}
                    </span>
                  }
                />
              );
            })}
          </dl>
        </section>
      ))}
      {fields.length === 0 && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Settings2 className="size-4" /> No custom {t("entity.singular", { case: "lower" })} fields yet — admins can add them in Settings.
        </p>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{value}</dd>
    </div>
  );
}

const ACTIVITY_ICON = { NOTE: MessageSquare, CALL: Phone, EMAIL: Mail, MEETING: Users, STAGE_CHANGE: ArrowRightLeft, SYSTEM: Circle } as const;

function TimelineTab({ entity }: { entity: EntityDetail }) {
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
      const res = await logActivityAction(workspace.slug, { type, body, entityId: entity.id });
      if (!res.ok) return setError(res.error);
      setBody("");
      nav.refresh();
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
        {entity.activities.map((a) => {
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
        {entity.activities.length === 0 && <li className="text-sm text-muted-foreground">No activity yet.</li>}
      </ol>
    </div>
  );
}

function TasksTab({ entity }: { entity: EntityDetail }) {
  const { t, workspace, config } = useNiche();
  const nav = useDrawerUrl();
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await createTaskAction(workspace.slug, { title, dueAt, assigneeId, entityId: entity.id });
      if (!res.ok) return setError(res.fieldErrors?.title?.[0] ?? res.error);
      setTitle("");
      setDueAt("");
      nav.refresh();
    });
  }
  function toggle(id: string, completed: boolean) {
    startTransition(async () => {
      const res = await setTaskCompletedAction(workspace.slug, id, completed);
      if (res.ok) nav.refresh();
    });
  }

  return (
    <div className="grid gap-4">
      <form onSubmit={add} className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-[1fr_auto_auto_auto]">
        <label htmlFor="task-title" className="sr-only">{t.action("new", "task")}</label>
        <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${t.action("add", "task")}…`} />
        <Input aria-label="Due date" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="sm:w-40" />
        <NativeSelect aria-label="Assignee" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className="sm:w-36">
          <option value="">Me</option>
          {config.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </NativeSelect>
        <Button disabled={pending || !title.trim()}><Plus /> Add</Button>
        {error && <p role="alert" className="text-xs text-destructive sm:col-span-4">{error}</p>}
      </form>
      <ul className="grid gap-1">
        {entity.tasks.map((task) => {
          const done = Boolean(task.completedAt);
          const overdue = !done && task.dueAt && new Date(task.dueAt) < new Date();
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
                {task.dueAt ? formatDate(task.dueAt, { timezone: "UTC" }) : "No date"}
              </span>
              <span className="hidden w-24 truncate text-right text-xs text-muted-foreground sm:block">{task.assignee}</span>
            </li>
          );
        })}
        {entity.tasks.length === 0 && <li className="text-sm text-muted-foreground">{t.empty("task")}.</li>}
      </ul>
    </div>
  );
}

function LinkedTab({ entity, fmt }: { entity: EntityDetail; fmt: { currency: string; timezone: string } }) {
  const { t } = useNiche();
  return (
    <div className="grid gap-6">
      <LinkedSection icon={ArrowRightLeft} title={t("deal.plural")} empty={t.empty("deal")}>
        {entity.deals.map((d) => (
          <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
            <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: d.stage.color }} />
            <span className="min-w-0 flex-1 truncate">{d.title}</span>
            <span className="text-xs text-muted-foreground">{d.pipeline} · {d.stage.name}</span>
            <span className="w-24 text-right tabular-nums">{formatMoney(d.value, fmt)}</span>
          </li>
        ))}
      </LinkedSection>
      <LinkedSection icon={CalendarDays} title={t("booking.plural")} empty={t.empty("booking")}>
        {entity.bookings.map((b) => (
          <li key={b.id} className="flex items-center gap-3 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{b.title}</span>
            {b.resource && <span className="text-xs text-muted-foreground">{b.resource}</span>}
            <span className="text-xs text-muted-foreground">{formatDate(b.startsAt, fmt, true)}</span>
            <Badge variant="outline">{b.status.toLowerCase().replace("_", " ")}</Badge>
          </li>
        ))}
      </LinkedSection>
      <LinkedSection icon={Receipt} title={`${t("quote.plural")} & ${t("invoice.plural")}`} empty={t.empty("invoice")}>
        {entity.invoices.map((i) => (
          <li key={i.id} className="flex items-center gap-3 py-2 text-sm">
            <span className="flex-1 font-mono text-xs">{i.number}</span>
            <span className="text-xs text-muted-foreground">{formatDate(i.issuedAt, fmt)}</span>
            <Badge variant={i.status === "PAID" ? "lime" : "outline"}>{i.status.toLowerCase()}</Badge>
            <span className="w-24 text-right tabular-nums">{formatMoney(i.total, fmt, 2)}</span>
          </li>
        ))}
      </LinkedSection>
    </div>
  );
}

function LinkedSection({ icon: Icon, title, empty, children }: { icon: typeof Receipt; title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section>
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Icon className="size-4 text-muted-foreground" /> {title}</h3>
      {children.length ? <ul className="divide-y">{children}</ul> : <p className="py-2 text-sm text-muted-foreground">{empty}.</p>}
    </section>
  );
}
