import type { Metadata } from "next";
import Link from "next/link";
import { ImportWizard } from "@/components/crm/import-wizard";
import { can } from "@/lib/rbac";
import { requireTenant } from "@/server/auth/context";
import { DealImportService } from "@/server/services/deal-import.service";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ pipeline?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: `Import ${ctx.terminology.deal.plural.toLowerCase()}` };
}

/** CSV import of deals into a pipeline (MANAGER+): upload → match columns → review (dry run) → import. */
export default async function ImportDealsPage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const sp = await searchParams;
  const plural = ctx.terminology.deal.plural;
  const back = <Link href={`/w/${ctx.slug}/pipeline`} className="text-sm text-muted-foreground hover:text-foreground">← {plural}</Link>;
  if (!can(ctx.role, "records.import")) {
    return (
      <div className="grid gap-4">
        {back}
        <h1 className="text-3xl font-semibold">Import {plural.toLowerCase()}</h1>
        <p role="alert" className="rounded-md border px-4 py-3 text-sm text-muted-foreground">Only managers and above can import. Ask an admin to change your role.</p>
      </div>
    );
  }
  const { fields, pipelines } = await DealImportService.options(ctx);
  const wanted = typeof sp.pipeline === "string" ? sp.pipeline : "";
  const initial = pipelines.find((p) => p.key === wanted) ?? pipelines.find((p) => p.isDefault) ?? pipelines[0];
  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="grid gap-1">
        {back}
        <h1 className="text-3xl font-semibold">Import {plural.toLowerCase()}</h1>
      </div>
      {initial ? (
        <ImportWizard kind="deal" slug={ctx.slug} fields={fields} pipelines={pipelines} initialPipeline={initial.key} />
      ) : (
        <p role="alert" className="text-sm text-muted-foreground">Add a pipeline in Settings first.</p>
      )}
    </div>
  );
}
