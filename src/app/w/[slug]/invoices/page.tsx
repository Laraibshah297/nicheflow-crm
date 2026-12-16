import { can } from "@/lib/rbac";
import { ExportButton } from "@/components/crm/export-button";
import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { InvoiceDrawer } from "@/components/invoices/invoice-drawer";
import { InvoiceTable } from "@/components/invoices/invoice-table";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { INVOICE_STATUS_LABEL, type InvoiceStatusKey } from "@/lib/invoices";
import { createTranslator } from "@/lib/terminology";
import { cn } from "@/lib/utils";
import { requireTenant } from "@/server/auth/context";
import { EntityService } from "@/server/services/entity.service";
import { InvoiceService } from "@/server/services/invoice.service";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: ctx.terminology.invoice.plural };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const STATUSES: Record<"INVOICE" | "QUOTE", InvoiceStatusKey[]> = {
  INVOICE: ["DRAFT", "SENT", "OVERDUE", "PAID", "VOID"],
  QUOTE: ["DRAFT", "SENT", "ACCEPTED", "DECLINED", "VOID"],
};

/** Invoices & quotes. URL: ?tab=quotes, ?status=, ?open=<id>, ?new=1[&entity&deal]. */
export default async function InvoicesPage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const sp = await searchParams;
  const t = createTranslator(ctx.terminology);
  const openId = one(sp.open);
  const prefillEntity = one(sp.entity);
  const tab = one(sp.tab) === "quotes" ? "QUOTE" : "INVOICE";

  const [list, detail, entity] = await Promise.all([
    InvoiceService.list(ctx, { kind: tab, status: one(sp.status) }),
    openId ? InvoiceService.detail(ctx, openId) : Promise.resolve(null),
    prefillEntity ? EntityService.summary(ctx, prefillEntity) : Promise.resolve(null),
  ]);

  const base = `/w/${ctx.slug}/invoices`;
  const qs = (patch: Record<string, string | null>, keep = true) => {
    const p = new URLSearchParams();
    if (keep) for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && !["open", "new", "entity", "deal"].includes(k)) p.set(k, v);
    for (const [k, v] of Object.entries(patch)) { if (v === null) p.delete(k); else p.set(k, v); }
    return p.size ? `${base}?${p}` : base;
  };
  const docs = tab === "QUOTE" ? t("quote.plural") : t("invoice.plural");
  const docsLower = docs.toLowerCase();
  const money = (n: number) => formatMoney(n, ctx, 2);
  const bs = list.byStatus;
  const all = Object.values(bs).reduce((s, x) => s + (x?.count ?? 0), 0);
  const stats = tab === "INVOICE"
    ? [
        { label: "Outstanding", value: money((bs.SENT?.total ?? 0) + (bs.OVERDUE?.total ?? 0)), sub: `${(bs.SENT?.count ?? 0) + (bs.OVERDUE?.count ?? 0)} open` },
        { label: "Overdue", value: money(bs.OVERDUE?.total ?? 0), sub: `${bs.OVERDUE?.count ?? 0} ${docsLower}`, alert: (bs.OVERDUE?.count ?? 0) > 0 },
        { label: "Paid", value: money(bs.PAID?.total ?? 0), sub: `${bs.PAID?.count ?? 0} ${docsLower}` },
      ]
    : [
        { label: "Awaiting reply", value: money(bs.SENT?.total ?? 0), sub: `${bs.SENT?.count ?? 0} sent` },
        { label: "Accepted", value: money(bs.ACCEPTED?.total ?? 0), sub: `${bs.ACCEPTED?.count ?? 0} ${docsLower}` },
        { label: "Drafts", value: money(bs.DRAFT?.total ?? 0), sub: `${bs.DRAFT?.count ?? 0} ${docsLower}` },
      ];
  const isNew = one(sp.new) === "1";

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">{docs}</h1>
          <p className="text-sm text-muted-foreground">Amounts in {ctx.currency}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can(ctx.role, "records.export") && <ExportButton slug={ctx.slug} resource={tab === "QUOTE" ? "quotes" : "invoices"} params={{ status: one(sp.status) }} />}
          <Button asChild><Link href={qs({ new: "1" })} scroll={false}><Plus /> {t.action("new", tab === "QUOTE" ? "quote" : "invoice")}</Link></Button>
        </div>
      </div>

      <nav aria-label="Document type" className="flex w-fit rounded-md border p-0.5">
        {(["INVOICE", "QUOTE"] as const).map((k) => (
          <Link
            key={k}
            href={qs({ tab: k === "QUOTE" ? "quotes" : null, status: null })}
            aria-current={tab === k ? "page" : undefined}
            className={cn("rounded px-3 py-1 text-sm", tab === k ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground")}
          >
            {k === "QUOTE" ? t("quote.plural") : t("invoice.plural")}
          </Link>
        ))}
      </nav>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border bg-card p-4">
            <dt className="text-xs text-muted-foreground">{s.label}</dt>
            <dd className={cn("mt-1 text-2xl font-semibold tabular-nums", s.alert && "text-destructive")}>{s.value}</dd>
            <dd className="text-xs text-muted-foreground tabular-nums">{s.sub}</dd>
          </div>
        ))}
      </dl>

      <nav aria-label="Filter by status" className="relative flex flex-wrap gap-1.5">
        <Link href={qs({ status: null })} aria-current={!list.status ? "page" : undefined} className={cn("rounded-full border px-3 py-1 text-xs", !list.status ? "border-primary bg-primary/10 font-medium" : "text-muted-foreground hover:text-foreground")}>
          All <span className="tabular-nums">{all}</span>
        </Link>
        {STATUSES[tab].map((s) => (
          <Link key={s} href={qs({ status: s })} aria-current={list.status === s ? "page" : undefined} className={cn("rounded-full border px-3 py-1 text-xs", list.status === s ? "border-primary bg-primary/10 font-medium" : "text-muted-foreground hover:text-foreground")}>
            {INVOICE_STATUS_LABEL[s]} <span className="tabular-nums">{bs[s]?.count ?? 0}</span>
          </Link>
        ))}
      </nav>

      <InvoiceTable
        items={list.items}
        hrefFor={(id) => qs({ open: id })}
        entityLabel={t("entity.singular")}
        kind={tab}
        caption={docs}
        timezone={ctx.timezone}
        empty={list.status ? `No ${INVOICE_STATUS_LABEL[list.status].toLowerCase()} ${docsLower}.` : `No ${docsLower} yet.`}
      />

      <InvoiceDrawer
        mode={
          detail
            ? { kind: "view", invoice: detail }
            : isNew
              ? { kind: "new", prefill: { kind: tab, entityId: entity?.id, entityName: entity?.name, dealId: entity ? one(sp.deal) : undefined } }
              : null
        }
      />
    </div>
  );
}
