import { BookingPageForm } from "@/components/settings/booking-page-form";
import { appLink } from "@/lib/email";
import { hasRole } from "@/lib/rbac";
import { requireTenant } from "@/server/auth/context";
import { BookingPageService } from "@/server/services/public-booking.service";

export const metadata = { title: "Booking page · Settings" };

export default async function BookingPageSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  if (!hasRole(ctx.role, "ADMIN")) return null;
  const data = await BookingPageService.get(ctx);
  return <BookingPageForm slug={ctx.slug} publicUrl={appLink(`/book/${ctx.slug}`)} initial={data.config} resources={data.resources} members={data.members} currency={data.currency} timezone={data.timezone} />;
}
