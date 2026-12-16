import { Upload } from "lucide-react";
import { can } from "@/lib/rbac";
import { ExportButton } from "@/components/crm/export-button";
import type { Metadata } from "next";
import Link from "next/link";
import { EntityDrawer } from "@/components/crm/entity-drawer";
import { EntityTable } from "@/components/crm/entity-table";
import { RecordsToolbar } from "@/components/crm/records-toolbar";
import { Button } from "@/components/ui/button";
import { createTranslator } from "@/lib/terminology";
import { requireTenant } from "@/server/auth/context";
import { EntityService } from "@/server/services/entity.service";
import { WorkspaceService } from "@/server/services/workspace.service";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: ctx.terminology.entity.plural };
}

/**
 * Entities list. All state lives in the URL: ?q, ?tag, ?owner=me, ?f.<key>[.gte|.lte], ?cursor,
 * plus ?open=<id> / ?new=1 for the drawer — so any view (including an open record) is linkable.
 */
export default async function EntitiesPage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const sp = await searchParams;
  const t = createTranslator(ctx.terminology);
  const openId = typeof sp.open === "string" ? sp.open : undefined;

  const [list, config, tags, detail] = await Promise.all([
    EntityService.list(ctx, sp),
    WorkspaceService.getConfig(ctx),
    EntityService.tags(ctx),
    openId ? EntityService.detail(ctx, openId) : Promise.resolve(null),
  ]);

  const base = `/w/${ctx.slug}/entities`;
  const qs = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string") p.set(k, v);
    for (const [k, v] of Object.entries(patch)) { if (v === null) p.delete(k); else p.set(k, v); }
    return p.size ? `${base}?${p}` : base;
  };
  const columns = config.fields.filter((f) => f.target === "ENTITY" && f.showOnCard);
  const filtered = Object.keys(sp).some((k) => k === "q" || k === "tag" || k === "owner" || k.startsWith("f."));

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">{t("entity.plural")}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {list.total} {list.total === 1 ? t("entity.singular", { case: "lower" }) : t("entity.plural", { case: "lower" })}
            {filtered && " match"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can(ctx.role, "records.import") && (
            <Button asChild variant="outline"><Link href={`/w/${ctx.slug}/entities/import`} data-import-link><Upload /> Import</Link></Button>
          )}
          {can(ctx.role, "records.export") && list.total > 0 && <ExportButton slug={ctx.slug} resource="entities" params={sp} />}
        </div>
      </div>

      <RecordsToolbar target="ENTITY" tags={tags} />

      {list.items.length > 0 ? (
        <EntityTable
          items={list.items}
          columns={columns}
          t={t}
          fmt={{ currency: ctx.currency, timezone: ctx.timezone }}
          hrefFor={(id) => qs({ open: id, new: null })}
        />
      ) : (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="font-medium">{filtered ? `No ${t("entity.plural", { case: "lower" })} match these filters` : t.empty("entity")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {filtered ? "Try removing a filter." : `Add your first ${t("entity.singular", { case: "lower" })} to get started.`}
          </p>
        </div>
      )}

      {(sp.cursor || list.nextCursor) && (
        <nav aria-label="Pagination" className="flex justify-between">
          <Button variant="outline" asChild disabled={!sp.cursor}>
            {sp.cursor ? <Link href={qs({ cursor: null, open: null })}>First page</Link> : <span>First page</span>}
          </Button>
          {list.nextCursor && (
            <Button variant="outline" asChild>
              <Link href={qs({ cursor: list.nextCursor, open: null })}>Next page</Link>
            </Button>
          )}
        </nav>
      )}

      <EntityDrawer mode={detail ? { kind: "view", entity: detail } : sp.new === "1" ? { kind: "new" } : null} />
    </div>
  );
}
