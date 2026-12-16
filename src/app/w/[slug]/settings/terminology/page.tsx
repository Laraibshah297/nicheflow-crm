import { TerminologyForm } from "@/components/settings/terminology-form";
import { NICHE_BLUEPRINTS } from "@/config/niches";
import { requireTenant } from "@/server/auth/context";

export const metadata = { title: "Terminology · Settings" };

export default async function TerminologySettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  const template = ctx.niche === "custom" ? null : (NICHE_BLUEPRINTS[ctx.niche]?.terminology ?? null);
  return <TerminologyForm slug={ctx.slug} initial={ctx.terminology} template={template} />;
}
