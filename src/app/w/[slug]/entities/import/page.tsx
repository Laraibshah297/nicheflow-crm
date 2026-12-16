import type { Metadata } from "next";
import Link from "next/link";
import { ImportWizard } from "@/components/crm/import-wizard";
import { can } from "@/lib/rbac";
import { requireTenant } from "@/server/auth/context";
import { ImportService } from "@/server/services/import.service";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: `Import ${ctx.terminology.entity.plural.toLowerCase()}` };
}

/** CSV import wizard (MANAGER+): upload → match columns → review (dry run) → import. */
export default async function ImportEntitiesPage({ params }: Props) {
  const ctx = await requireTenant((await params).slug);
  const plural = ctx.terminology.entity.plural;
  const back = <Link href={`/w/${ctx.slug}/entities`} className="text-sm text-muted-foreground hover:text-foreground">← {plural}</Link>;
  if (!can(ctx.role, "records.import")) {
    return (
      <div className="grid gap-4">
        {back}
        <h1 className="text-3xl font-semibold">Import {plural.toLowerCase()}</h1>
        <p role="alert" className="rounded-md border px-4 py-3 text-sm text-muted-foreground">Only managers and above can import. Ask an admin to change your role.</p>
      </div>
    );
  }
  const fields = await ImportService.fields(ctx);
  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="grid gap-1">
        {back}
        <h1 className="text-3xl font-semibold">Import {plural.toLowerCase()}</h1>
      </div>
      <ImportWizard slug={ctx.slug} fields={fields} />
    </div>
  );
}
