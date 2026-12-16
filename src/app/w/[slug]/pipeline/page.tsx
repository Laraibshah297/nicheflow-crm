import type { Metadata } from "next";
import Link from "next/link";
import { DealDrawer, type DealDrawerMode } from "@/components/crm/deal-drawer";
import { KanbanBoard } from "@/components/crm/kanban/kanban-board";
import { RecordsToolbar } from "@/components/crm/records-toolbar";
import { createTranslator } from "@/lib/terminology";
import { cn } from "@/lib/utils";
import { requireTenant } from "@/server/auth/context";
import { DealService } from "@/server/services/deal.service";
import { EntityService } from "@/server/services/entity.service";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: ctx.terminology.deal.plural };
}

/** Board filters that define the data (and the client cache key). Drawer params are excluded. */
const BOARD_PARAMS = (k: string) => k === "q" || k === "owner" || k.startsWith("f.");

/**
 * Pipeline board. URL state: ?pipeline=<key>, ?q, ?owner=me, ?f.<key>[.gte|.lte] (DEAL fields),
 * plus ?open=<dealId> or ?new=1[&stage=<id>][&entity=<id>] for the drawer.
 */
export default async function PipelinePage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const sp = await searchParams;
  const t = createTranslator(ctx.terminology);
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const openId = str("open");
  const entityId = str("entity");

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
        {pipelines.length > 1 && (
          <nav aria-label="Pipelines" className="flex gap-1 rounded-lg border p-1">
            {pipelines.map((p) => (
              <Link
                key={p.key}
                href={tabHref(p.key)}
                aria-current={p.key === board.pipeline.key ? "page" : undefined}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground",
                  p.key === board.pipeline.key && "bg-secondary font-medium text-foreground",
                )}
              >
                {p.name}
              </Link>
            ))}
          </nav>
        )}
      </div>

      <RecordsToolbar target="DEAL" term="deal" searchHint="title, name or phone" />

      <KanbanBoard key={query} initial={board} query={query} />

      <DealDrawer mode={mode} />
    </div>
  );
}
