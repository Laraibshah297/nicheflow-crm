import { FieldSettings } from "@/components/settings/field-settings";
import { requireTenant } from "@/server/auth/context";
import { SettingsService } from "@/server/services/settings.service";

export const metadata = { title: "Fields · Settings" };

export default async function FieldsSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  return <FieldSettings slug={ctx.slug} fields={await SettingsService.fields(ctx)} />;
}
