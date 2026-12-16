import type { Metadata } from "next";
import Link from "next/link";
import { Kanban, List, Upload } from "lucide-react";
import { DealDrawer, type DealDrawerMode } from "@/components/crm/deal-drawer";
import { DealTable } from "@/components/crm/deal-table";
import { ExportButton } from "@/components/crm/export-button";
import { KanbanBoard } from "@/components/crm/kanban/kanban-board";
import { RecordsToolbar } from "@/components/crm/records-toolbar";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { can } from "@/lib/rbac";
import { createTranslator } from "@/lib/terminology";
import { cn } from "@/lib/utils";
import { requireTenant } from "@/server/auth/context";
import { DealService } from "@/server/services/deal.service";
import { EntityService } from "@/server/services/entity.service";
import { WorkspaceService } from "@/server/services/workspace.service";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: ctx.terminology.deal.plural };
}

/** Board filters that define the data (and the client cache key). Drawer params are excluded. */
const BOARD_PARAMS = (k: string) => k === "q" || k === "owner" || k.startsWith("f.");

/**
 * Pipeline board or list. URL state: ?pipeline=<key>, ?view=list, ?q, ?owner=me, ?f.<key>[.gte|.lte]
 * (DEAL fields), list-only ?status=OPEN|WON|LOST and ?cursor, plus ?open=<dealId> or
 * ?new=1[&stage=<id>][&entity=<id>] for the drawer.
 */
export default async function PipelinePage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const sp = await searchParams;
  const t = createTranslator(ctx.terminology);
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const openId = str("open");
  const entityId = str("entity");

  if (str("view") === "list") return <DealListView ctx={ctx} sp={sp} />;

  const [board, detail, prefillEntity, pipelines] = await Promise.all([
    DealService.board(ctx, sp),
    openId ? DealService.detail(ctx, openId) : Promise.resolve(null),
    entityId ? EntityService.summary(ctx, entityId) : Promise.resolve(null),
    DealService.pipelines(ctx),
  ]);

  if (!board) {
    return (
      <div className="rounded-xl border border-dashed p-10 text-center">
        <p className="font-medium">No pipeline yet</p>
        <p className="mt-1 text-sm text-muted-foreground">An admin can add one in Settings.</p>
      </div>
    );
  }

  const query = new URLSearchParams(
    [["pipeline", board.pipeline.key], ...Object.entries(sp).filter(([k, v]) => BOARD_PARAMS(k) && typeof v === "string").sort()] as [string, string][],
  ).toString();
  const filtered = Object.keys(sp).some(BOARD_PARAMS);
  const tabHref = (key: string) => {
    const p = new URLSearchParams(Object.entries(sp).filter(([k, v]) => (k === "q" || k === "owner") && typeof v === "string") as [string, string][]);
    p.set("pipeline", key);
    return `/w/${ctx.slug}/pipeline?${p}`;
  };

  let mode: DealDrawerMode | null = null;
  if (detail) mode = { kind: "view", deal: detail };
  else if (str("new") === "1") {
    mode = { kind: "new", pipelineId: board.pipeline.id, stageId: str("stage"), entity: prefillEntity ?? undefined };
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">{t("deal.plural")}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {board.deals.length} {board.deals.length === 1 ? t("deal.singular", { case: "lower" }) : t("deal.plural", { case: "lower" })}
            {filtered && " match"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PipelineTabs pipelines={pipelines} current={board.pipeline.key} href={tabHref} />
          <ViewToggle slug={ctx.slug} sp={sp} pipeline={board.pipeline.key} view="board" />
          {can(ctx.role, "records.import") && (
            <Button asChild variant="outline"><Link href={`/w/${ctx.slug}/pipeline/import?pipeline=${encodeURIComponent(board.pipeline.key)}`} data-import-link><Upload /> Import</Link></Button>
          )}
          {can(ctx.role, "records.export") && board.deals.length > 0 && (
            <ExportButton slug={ctx.slug} resource="deals" params={{ ...Object.fromEntries(Object.entries(sp).filter(([k]) => BOARD_PARAMS(k))), pipeline: board.pipeline.key }} />
          )}
        </div>
      </div>

      <RecordsToolbar target="DEAL" term="deal" searchHint="title, name or phone" />

      <KanbanBoard key={query} initial={board} query={query} />

      <DealDrawer mode={mode} />
    </div>
  );
}

type Sp = Record<string, string | string[] | undefined>;

function PipelineTabs({ pipelines, current, href }: { pipelines: { key: string; name: string }[]; current: string; href: (key: string) => string }) {
  if (pipelines.length < 2) return null;
  return (
    <nav aria-label="Pipelines" className="flex gap-1 rounded-lg border p-1">
      {pipelines.map((p) => (
        <Link
          key={p.key}
          href={href(p.key)}
          aria-current={p.key === current ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground",
            p.key === current && "bg-secondary font-medium text-foreground",
          )}
        >
          {p.name}
        </Link>
      ))}
    </nav>
  );
}

/** Board ⇄ list switch; keeps the pipeline and data filters, drops drawer/paging params. */
function ViewToggle({ slug, sp, pipeline, view }: { slug: string; sp: Sp; pipeline: string; view: "board" | "list" }) {
  const href = (v: "board" | "list") => {
    const p = new URLSearchParams(Object.entries(sp).filter(([k, val]) => BOARD_PARAMS(k) && typeof val === "string") as [string, string][]);
    p.set("pipeline", pipeline);
    if (v === "list") p.set("view", "list");
    return `/w/${slug}/pipeline?${p}`;
  };
  const item = (v: "board" | "list", label: string, Icon: typeof List) => (
    <Link
      href={href(v)}
      aria-current={view === v ? "page" : undefined}
      className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:text-foreground", view === v && "bg-secondary font-medium text-foreground")}
    >
      <Icon className="size-4" aria-hidden /> {label}
    </Link>
  );
  return (
    <nav aria-label="View" className="flex gap-1 rounded-lg border p-1">
      {item("board", "Board", Kanban)}
      {item("list", "List", List)}
    </nav>
  );
}

const STATUS_TABS = [
  { key: null, label: "All" },
  { key: "OPEN", label: "Open" },
  { key: "WON", label: "Won" },
  { key: "LOST", label: "Lost" },
] as const;

async function DealListView({ ctx, sp }: { ctx: Awaited<ReturnType<typeof requireTenant>>; sp: Sp }) {
  const t = createTranslator(ctx.terminology);
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const openId = str("open");
  const entityId = str("entity");
  const [list, pipelines, config, detail, prefillEntity] = await Promise.all([
    DealService.listView(ctx, sp),
    DealService.pipelines(ctx),
    WorkspaceService.getConfig(ctx),
    openId ? DealService.detail(ctx, openId) : Promise.resolve(null),
    entityId ? EntityService.summary(ctx, entityId) : Promise.resolve(null),
  ]);
  if (!list) {
    return (
      <div className="rounded-xl border border-dashed p-10 text-center">
        <p className="font-medium">No pipeline yet</p>
        <p className="mt-1 text-sm text-muted-foreground">An admin can add one in Settings.</p>
      </div>
    );
  }

  const base = `/w/${ctx.slug}/pipeline`;
  const qs = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string") p.set(k, v);
    p.set("pipeline", list.pipeline.key);
    p.set("view", "list");
    for (const [k, v] of Object.entries(patch)) { if (v === null) p.delete(k); else p.set(k, v); }
    return `${base}?${p}`;
  };
  const tabHref = (key: string) => {
    const p = new URLSearchParams(Object.entries(sp).filter(([k, v]) => (k === "q" || k === "owner") && typeof v === "string") as [string, string][]);
    p.set("pipeline", key);
    p.set("view", "list");
    return `${base}?${p}`;
  };
  const status = str("status");
  const filtered = Object.keys(sp).some((k) => BOARD_PARAMS(k) || k === "status");
  const fmt = { currency: ctx.currency, timezone: ctx.timezone };
  const columns = config.fields.filter((f) => f.target === "DEAL" && f.showOnCard);

  let mode: DealDrawerMode | null = null;
  if (detail) mode = { kind: "view", deal: detail };
  else if (str("new") === "1" && list.pipeline.firstStageId) {
    mode = { kind: "new", pipelineId: list.pipeline.id, stageId: str("stage") ?? list.pipeline.firstStageId, entity: prefillEntity ?? undefined };
  }

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">{t("deal.plural")}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {list.totals.count} {list.totals.count === 1 ? t("deal.singular", { case: "lower" }) : t("deal.plural", { case: "lower" })}
            {filtered && " match"} · {formatMoney(list.totals.value, fmt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PipelineTabs pipelines={pipelines} current={list.pipeline.key} href={tabHref} />
          <ViewToggle slug={ctx.slug} sp={sp} pipeline={list.pipeline.key} view="list" />
          {can(ctx.role, "records.import") && (
            <Button asChild variant="outline"><Link href={`/w/${ctx.slug}/pipeline/import?pipeline=${encodeURIComponent(list.pipeline.key)}`} data-import-link><Upload /> Import</Link></Button>
          )}
          {can(ctx.role, "records.export") && list.totals.count > 0 && (
            <ExportButton slug={ctx.slug} resource="deals" params={{ ...Object.fromEntries(Object.entries(sp).filter(([k]) => BOARD_PARAMS(k) || k === "status")), pipeline: list.pipeline.key }} />
          )}
        </div>
      </div>

      <RecordsToolbar target="DEAL" term="deal" searchHint="title, name or phone" />

      <nav aria-label="Status" className="flex flex-wrap gap-2">
        {STATUS_TABS.map((s) => (
          <Link
            key={s.label}
            href={qs({ status: s.key, cursor: null, open: null })}
            aria-current={(status ?? null) === s.key ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1 text-sm text-muted-foreground hover:text-foreground",
              (status ?? null) === s.key && "border-primary/50 bg-primary/10 font-medium text-foreground",
            )}
          >
            {s.label}
          </Link>
        ))}
      </nav>

      {list.items.length > 0 ? (
        <DealTable items={list.items} columns={columns} t={t} fmt={fmt} hrefFor={(id) => qs({ open: id, new: null })} />
      ) : (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="font-medium">{filtered ? `No ${t("deal.plural", { case: "lower" })} match these filters` : t.empty("deal")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{filtered ? "Try removing a filter." : "Switch to the board to add one to a stage."}</p>
        </div>
      )}

      {(str("cursor") || list.nextCursor) && (
        <nav aria-label="Pagination" className="flex justify-between">
          <Button variant="outline" asChild disabled={!str("cursor")}>
            {str("cursor") ? <Link href={qs({ cursor: null, open: null })}>First page</Link> : <span>First page</span>}
          </Button>
          {list.nextCursor && (
            <Button variant="outline" asChild>
              <Link href={qs({ cursor: list.nextCursor, open: null })}>Next page</Link>
            </Button>
          )}
        </nav>
      )}

      <DealDrawer mode={mode} />
    </div>
  );
}
