"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Loader2, Pencil, Plus, Receipt, Trash2, User } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet } from "@/components/ui/sheet";
import { Tabs } from "@/components/ui/tabs";
import { formatDate, formatMoney, relativeTime } from "@/lib/format";
import { can } from "@/lib/rbac";
import { deleteDealAction, moveDealStageAction } from "@/server/actions/deal.actions";
import type { DealDetail } from "@/server/services/deal.service";
import { DealForm } from "./deal-form";
import { CustomFieldDetails, LinkedSection, Row, TasksPanel, TimelinePanel, useDrawerUrl } from "./record-panels";

export type DealDrawerMode =
  | { kind: "view"; deal: DealDetail }
  | { kind: "new"; pipelineId: string; stageId?: string; entity?: { id: string; name: string } };
type Tab = "details" | "timeline" | "tasks" | "linked";

export function DealDrawer({ mode }: { mode: DealDrawerMode | null }) {
  const { t, workspace } = useNiche();
  const nav = useDrawerUrl();
  const router = useRouter();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [, startRefresh] = useTransition();
  const deal = mode?.kind === "view" ? mode.deal : null;
  const invalidateBoard = () => void qc.invalidateQueries({ queryKey: ["board", workspace.slug] });

  return (
    <Sheet
      open={mode !== null}
      onClose={() => {
        setEditing(false);
        nav.close();
      }}
      title={mode?.kind === "new" ? t.action("new", "deal") : editing && deal ? `Edit ${deal.title}` : (deal?.title ?? "")}
      description={
        deal && !editing ? (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link href={`/w/${workspace.slug}/entities?open=${deal.entityId}`} className="inline-flex items-center gap-1 hover:text-foreground">
              <User className="size-3.5" /> {deal.entity.name}
            </Link>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: deal.stage.color }} /> {deal.pipeline.name} · {deal.stage.name}
            </span>
            {deal.status !== "OPEN" && <Badge variant={deal.status === "WON" ? "lime" : "outline"}>{deal.status.toLowerCase()}</Badge>}
          </span>
        ) : undefined
      }
    >
      {mode?.kind === "new" && (
        <DealForm
          pipelineId={mode.pipelineId}
          defaults={{ stageId: mode.stageId, entity: mode.entity }}
          onCancel={nav.close}
          onSaved={(id) => {
            invalidateBoard();
            nav.open(id);
          }}
        />
      )}
      {deal && editing && (
        <DealForm
          initial={deal}
          pipelineId={deal.pipeline.id}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            invalidateBoard();
            startRefresh(() => {
              router.refresh();
              setEditing(false);
            });
          }}
        />
      )}
      {deal && !editing && <DealView key={deal.id} deal={deal} onEdit={() => setEditing(true)} onChanged={invalidateBoard} />}
    </Sheet>
  );
}

function DealView({ deal, onEdit, onChanged }: { deal: DealDetail; onEdit: () => void; onChanged: () => void }) {
  const { t, role, workspace, config } = useNiche();
  const nav = useDrawerUrl();
  const [tab, setTab] = useState<Tab>("details");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const stages = config.pipelines.find((p) => p.id === deal.pipeline.id)?.stages ?? [];
  const fmt = { currency: workspace.currency, timezone: workspace.timezone };
  const openTasks = deal.tasks.filter((x) => !x.completedAt).length;

  function moveTo(stageId: string) {
    setError(null);
    startTransition(async () => {
      const res = await moveDealStageAction(workspace.slug, { dealId: deal.id, toStageId: stageId, beforeId: null, afterId: null });
      if (!res.ok) return setError(res.error);
      onChanged();
      nav.refresh();
    });
  }

  function remove() {
    if (!confirm(`Delete ${deal.title}? It stays in the Trash for 30 days, where a manager can restore it.`)) return;
    startTransition(async () => {
      const res = await deleteDealAction(workspace.slug, deal.id);
      if (!res.ok) return setError(res.error);
      onChanged();
      nav.close();
    });
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-5 py-3">
        <Button size="sm" variant="outline" onClick={onEdit}><Pencil /> Edit</Button>
        {can(role, "records.delete") && (
          <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={remove} disabled={pending}>
            <Trash2 /> Delete
          </Button>
        )}
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          {pending && <Loader2 className="size-3.5 animate-spin" />}
          Stage
          <NativeSelect aria-label="Move to stage" value={deal.stageId} disabled={pending} onChange={(e) => moveTo(e.target.value)} className="h-8 w-auto">
            {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NativeSelect>
        </label>
      </div>
      {error && <p role="alert" className="mx-5 mb-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "details", label: "Details" },
          { key: "timeline", label: "Timeline", count: deal.activities.length },
          { key: "tasks", label: t("task.plural"), count: openTasks },
          { key: "linked", label: "Linked", count: deal.bookings.length + deal.invoices.length },
        ]}
      />
      <div role="tabpanel" className="p-5">
        {tab === "details" && (
          <div className="grid gap-6">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
              <Row label="Value" value={<span className="tabular-nums">{formatMoney(deal.value, fmt)}</span>} />
              <Row label="Probability" value={`${deal.stage.probability}%`} />
              <Row label="Expected close" value={deal.expectedCloseAt ? formatDate(deal.expectedCloseAt, { timezone: "UTC" }) : "—"} />
              <Row label="Owner" value={deal.owner ?? "—"} />
              <Row label="Created" value={formatDate(deal.createdAt, fmt)} />
              <Row label={deal.closedAt ? "Closed" : "Updated"} value={deal.closedAt ? formatDate(deal.closedAt, fmt) : relativeTime(deal.updatedAt)} />
            </dl>
            <CustomFieldDetails target="DEAL" data={deal.customData} />
          </div>
        )}
        {tab === "timeline" && <TimelinePanel activities={deal.activities} link={{ dealId: deal.id }} />}
        {tab === "tasks" && <TasksPanel tasks={deal.tasks} link={{ dealId: deal.id }} onChanged={onChanged} />}
        {tab === "linked" && (
          <div className="grid gap-6">
            <div>
              <LinkedSection icon={CalendarDays} title={t("booking.plural")} empty={t.empty("booking")}>
                {deal.bookings.map((b) => (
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
                <Link href={`/w/${workspace.slug}/bookings?new=1&entity=${deal.entityId}`}><Plus /> {t.action("new", "booking")}</Link>
              </Button>
            </div>
            <div>
              <LinkedSection icon={Receipt} title={`${t("quote.plural")} & ${t("invoice.plural")}`} empty={t.empty("invoice")}>
                {deal.invoices.map((i) => (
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
                <Link href={`/w/${workspace.slug}/invoices?new=1&entity=${deal.entityId}&deal=${deal.id}`}><Plus /> {t.action("new", "invoice")}</Link>
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
