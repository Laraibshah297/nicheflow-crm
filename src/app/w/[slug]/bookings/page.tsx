import { can } from "@/lib/rbac";
import { ExportButton } from "@/components/crm/export-button";
import { Upload } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { BookingDrawer } from "@/components/bookings/booking-drawer";
import { BookingsToolbar } from "@/components/bookings/bookings-toolbar";
import { WeekCalendar } from "@/components/bookings/week-calendar";
import { addDaysIso, isIsoDate, localParts } from "@/lib/time";
import { createTranslator } from "@/lib/terminology";
import { requireTenant } from "@/server/auth/context";
import { BookingService } from "@/server/services/booking.service";
import { EntityService } from "@/server/services/entity.service";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: ctx.terminology.booking.plural };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Week calendar. URL: ?week=<any date>, ?resource, ?assignee=me, ?open=<id>, ?new=1[&entity&date&time&resource]. */
export default async function BookingsPage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const sp = await searchParams;
  const t = createTranslator(ctx.terminology);
  const openId = one(sp.open);
  const prefillEntity = one(sp.entity);

  const [week, detail, entity] = await Promise.all([
    BookingService.week(ctx, { week: one(sp.week), resource: one(sp.resource), assignee: one(sp.assignee) }),
    openId ? BookingService.detail(ctx, openId) : Promise.resolve(null),
    prefillEntity ? EntityService.summary(ctx, prefillEntity) : Promise.resolve(null),
  ]);

  const base = `/w/${ctx.slug}/bookings`;
  const qs = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && !["open", "new", "entity", "date", "time"].includes(k)) p.set(k, v);
    for (const [k, v] of Object.entries(patch)) { if (v === null) p.delete(k); else p.set(k, v); }
    return p.size ? `${base}?${p}` : base;
  };
  const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const last = addDaysIso(week.weekStart, 6);
  const label = `${fmt(week.weekStart, { month: "short", day: "numeric" })} – ${fmt(last, { month: week.weekStart.slice(5, 7) === last.slice(5, 7) ? undefined : "short", day: "numeric" })}, ${last.slice(0, 4)}`;
  const active = week.bookings.filter((b) => b.status !== "CANCELLED").length;
  const prefillDate = one(sp.date);
  const prefillTime = one(sp.time);

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">{t("booking.plural")}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {active} {active === 1 ? t("booking.singular", { case: "lower" }) : t("booking.plural", { case: "lower" })} this week · times in {ctx.timezone}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can(ctx.role, "records.import") && (
            <Button asChild variant="outline"><Link href={`/w/${ctx.slug}/bookings/import`} data-import-link><Upload /> Import</Link></Button>
          )}
          {can(ctx.role, "records.export") && <ExportButton slug={ctx.slug} resource="bookings" params={{ from: week.weekStart, to: last }} label="Export week" />}
        </div>
      </div>
      <BookingsToolbar prevWeek={week.prevWeek} nextWeek={week.nextWeek} label={label} isThisWeek={week.days.includes(week.today)} />
      <WeekCalendar
        days={week.days}
        today={week.today}
        nowMinutes={localParts(new Date(), ctx.timezone).minutes}
        bookings={week.bookings}
        hrefFor={(id) => qs({ open: id })}
        newHref={(date, time) => qs({ new: "1", date, time })}
        emptyLabel={`No ${t("booking.plural", { case: "lower" })} — add one`}
      />
      <BookingDrawer
        mode={
          detail
            ? { kind: "view", booking: detail }
            : one(sp.new) === "1"
              ? {
                  kind: "new",
                  prefill: {
                    entityId: entity?.id,
                    entityName: entity?.name,
                    date: isIsoDate(prefillDate) ? prefillDate : week.days.includes(week.today) ? week.today : week.weekStart,
                    time: prefillTime && /^\d{2}:\d{2}$/.test(prefillTime) ? prefillTime : undefined,
                    resource: one(sp.resource),
                  },
                }
              : null
        }
      />
    </div>
  );
}
