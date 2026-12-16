"use client";

import { ArrowRightLeft, CalendarDays, Loader2, Mail, Pencil, Phone, Plus, Receipt, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { Tabs } from "@/components/ui/tabs";
import { formatDate, formatMoney, relativeTime } from "@/lib/format";
import { can } from "@/lib/rbac";
import { deleteEntityAction } from "@/server/actions/record.actions";
import type { EntityDetail } from "@/server/services/entity.service";
import { EntityForm } from "./entity-form";
import { CustomFieldDetails, LinkedSection, Row, TasksPanel, TimelinePanel, useDrawerUrl } from "./record-panels";

export { useDrawerUrl } from "./record-panels";

type Mode = { kind: "view"; entity: EntityDetail } | { kind: "new" };
type Tab = "details" | "timeline" | "tasks" | "linked";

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
  const fmt = { currency: workspace.currency, timezone: workspace.timezone };

  function remove() {
    if (!confirm(`Delete ${entity.name}? It stays in the Trash for 30 days, where a manager can restore it.`)) return;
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
        {tab === "details" && (
          <div className="grid gap-6">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
              <Row label="Type" value={entity.kind === "PERSON" ? "Person" : "Organization"} />
              <Row label="Source" value={entity.source ?? "—"} />
              <Row label="Added" value={formatDate(entity.createdAt, fmt)} />
              <Row label="Updated" value={relativeTime(entity.updatedAt)} />
            </dl>
            <CustomFieldDetails target="ENTITY" data={entity.customData} />
          </div>
        )}
        {tab === "timeline" && <TimelinePanel activities={entity.activities} link={{ entityId: entity.id }} />}
        {tab === "tasks" && <TasksPanel tasks={entity.tasks} link={{ entityId: entity.id }} />}
        {tab === "linked" && <LinkedTab entity={entity} fmt={fmt} />}
      </div>
    </div>
  );
}

function LinkedTab({ entity, fmt }: { entity: EntityDetail; fmt: { currency: string; timezone: string } }) {
  const { t, workspace } = useNiche();
  const board = (q: Record<string, string>) => `/w/${workspace.slug}/pipeline?${new URLSearchParams(q)}`;
  return (
    <div className="grid gap-6">
      <div>
        <LinkedSection icon={ArrowRightLeft} title={t("deal.plural")} empty={t.empty("deal")}>
          {entity.deals.map((d) => (
            <li key={d.id}>
              <Link href={board({ pipeline: d.pipelineKey, open: d.id })} className="flex items-center gap-3 py-2 text-sm hover:text-primary">
                <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: d.stage.color }} />
                <span className="min-w-0 flex-1 truncate">{d.title}</span>
                <span className="text-xs text-muted-foreground">{d.pipeline} · {d.stage.name}</span>
                <span className="w-24 text-right tabular-nums">{formatMoney(d.value, fmt)}</span>
              </Link>
            </li>
          ))}
        </LinkedSection>
        <Button asChild size="sm" variant="outline" className="mt-2">
          <Link href={board({ new: "1", entity: entity.id })}><Plus /> {t.action("new", "deal")}</Link>
        </Button>
      </div>
      <div>
        <LinkedSection icon={CalendarDays} title={t("booking.plural")} empty={t.empty("booking")}>
          {entity.bookings.map((b) => (
            <li key={b.id}>
              <Link href={`/w/${workspace.slug}/bookings?week=${new Date(b.startsAt).toISOString().slice(0, 10)}&open=${b.id}`} className="flex items-center gap-3 py-2 text-sm hover:text-primary">
                <span className="min-w-0 flex-1 truncate">{b.title}</span>
                {b.resource && <span className="text-xs text-muted-foreground">{b.resource}</span>}
                <span className="text-xs text-muted-foreground">{formatDate(b.startsAt, fmt, true)}</span>
                <Badge variant="outline">{b.status.toLowerCase().replace("_", " ")}</Badge>
              </Link>
            </li>
          ))}
        </LinkedSection>
        <Button asChild size="sm" variant="outline" className="mt-2">
          <Link href={`/w/${workspace.slug}/bookings?new=1&entity=${entity.id}`}><Plus /> {t.action("new", "booking")}</Link>
        </Button>
      </div>
      <div>
        <LinkedSection icon={Receipt} title={`${t("quote.plural")} & ${t("invoice.plural")}`} empty={t.empty("invoice")}>
          {entity.invoices.map((i) => (
            <li key={i.id}>
              <Link href={`/w/${workspace.slug}/invoices?open=${i.id}`} className="flex items-center gap-3 py-2 text-sm hover:text-primary">
                <span className="flex-1 font-mono text-xs">{i.number}</span>
                <span className="text-xs text-muted-foreground">{formatDate(i.issuedAt, fmt)}</span>
                <Badge variant={i.status === "PAID" ? "lime" : "outline"}>{i.status.toLowerCase()}</Badge>
                <span className="w-24 text-right tabular-nums">{formatMoney(i.total, fmt, 2)}</span>
              </Link>
            </li>
          ))}
        </LinkedSection>
        <Button asChild size="sm" variant="outline" className="mt-2">
          <Link href={`/w/${workspace.slug}/invoices?new=1&entity=${entity.id}`}><Plus /> {t.action("new", "invoice")}</Link>
        </Button>
      </div>
    </div>
  );
}
