import { PaymentSettings } from "@/components/settings/payment-settings";
import { requireTenant } from "@/server/auth/context";
import { PaymentService } from "@/server/services/payment.service";

export const metadata = { title: "Payments · Settings" };

export default async function PaymentSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  return <PaymentSettings slug={ctx.slug} data={await PaymentService.settings(ctx)} />;
}
