import { PlanFeatureNotice } from "@/components/settings/plan-usage";
import { PlanService } from "@/server/services/plan.service";
import { BookingPageForm } from "@/components/settings/booking-page-form";
import { BookingRemindersForm } from "@/components/settings/booking-reminders-form";
import { BookingReminderService } from "@/server/services/booking-reminder.service";
import { appLink } from "@/lib/email";
import { hasRole } from "@/lib/rbac";
import { requireTenant } from "@/server/auth/context";
import { BookingPageService } from "@/server/services/public-booking.service";

export const metadata = { title: "Booking page · Settings" };

export default async function BookingPageSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenant(slug);
  if (!hasRole(ctx.role, "ADMIN")) return null;
  const [data, reminders, blocked] = await Promise.all([BookingPageService.get(ctx), BookingReminderService.get(ctx), PlanService.featureBlock(undefined, ctx.tenantId, "bookingReminders")]);
  return (
    <div className="grid grid-cols-1 gap-6">
      {blocked && <PlanFeatureNotice slug={ctx.slug} message={`${blocked} Reminders you turn on here won't be sent until then.`} />}
      <BookingRemindersForm slug={ctx.slug} initial={reminders} />
      <BookingPageForm slug={ctx.slug} publicUrl={appLink(`/book/${ctx.slug}`)} initial={data.config} resources={data.resources} members={data.members} currency={data.currency} timezone={data.timezone} />
    </div>
  );
}
