import Link from "next/link";
import { hourWindow, layoutDay } from "@/lib/calendar-layout";
import { BOOKING_STATUS_LABEL } from "@/lib/validation/bookings";
import { cn } from "@/lib/utils";
import type { BookingView } from "@/server/services/booking.service";

const HOUR_PX = 56;

type Props = {
  days: string[];
  today: string;
  nowMinutes: number;
  bookings: BookingView[];
  hrefFor: (id: string) => string;
  newHref: (date: string, time: string) => string;
  emptyLabel: string;
};

const dayLabel = (iso: string, style: "short" | "long") =>
  new Intl.DateTimeFormat("en", { weekday: style, day: "numeric", month: style === "long" ? "long" : "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

const tone: Record<BookingView["status"], string> = {
  SCHEDULED: "border-l-primary bg-card",
  CONFIRMED: "border-l-primary bg-accent text-accent-foreground",
  COMPLETED: "border-l-muted-foreground/50 bg-secondary text-muted-foreground",
  NO_SHOW: "border-l-destructive/70 bg-secondary text-muted-foreground",
  CANCELLED: "border-l-muted-foreground/30 bg-transparent text-muted-foreground line-through opacity-70",
};

const describe = (b: BookingView) =>
  `${b.startTime}–${b.endTime}, ${b.title}, ${b.entity.name}${b.resource ? `, ${b.resource}` : ""}${b.assignee ? `, with ${b.assignee.name}` : ""}, ${BOOKING_STATUS_LABEL[b.status]}${b.source === "booking_page" ? ", booked online" : ""}`;

/**
 * Server-rendered week grid (md+) and agenda list (phones). Every booking is a link that opens the
 * drawer; empty hour cells are mouse shortcuts for "new booking here" (keyboard users have the
 * New button, so the cells stay out of the tab order).
 */
export function WeekCalendar({ days, today, nowMinutes, bookings, hrefFor, newHref, emptyLabel }: Props) {
  const byDay = new Map(days.map((d) => [d, [] as BookingView[]]));
  for (const b of bookings) byDay.get(b.date)?.push(b);
  const spans = bookings.map((b) => ({ start: b.startMinutes, end: b.startMinutes + b.durationMinutes }));
  const { from, to } = hourWindow(spans);
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

  return (
    <>
      {/* Week grid */}
      <div className="relative hidden overflow-x-auto rounded-xl border md:block">
        <div className="grid min-w-[760px] grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]">
          <div className="sticky top-0 border-b bg-card" />
          {days.map((d) => (
            <div key={d} className={cn("border-b border-l bg-card px-2 py-2 text-center text-xs", d === today && "text-primary")}>
              <span className="font-medium">{dayLabel(d, "short")}</span>
              {d === today && <span className="sr-only"> (today)</span>}
            </div>
          ))}
          <div className="relative" style={{ height: hours.length * HOUR_PX }}>
            {hours.map((h, i) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums" style={{ top: i * HOUR_PX }}>
                {i === 0 ? "" : hh(h)}
              </span>
            ))}
          </div>
          {days.map((d) => {
            const items = byDay.get(d) ?? [];
            const lanes = layoutDay(items.map((b) => ({ id: b.id, start: b.startMinutes, end: b.startMinutes + b.durationMinutes })));
            return (
              <div key={d} className={cn("relative border-l", d === today && "bg-accent/20")} style={{ height: hours.length * HOUR_PX }} data-day={d}>
                {hours.map((h, i) => (
                  <Link
                    key={h}
                    href={newHref(d, hh(h))}
                    scroll={false}
                    tabIndex={-1}
                    aria-hidden
                    className="absolute inset-x-0 border-t border-dashed border-border/60 hover:bg-secondary/60"
                    style={{ top: i * HOUR_PX, height: HOUR_PX }}
                  />
                ))}
                {d === today && nowMinutes >= from * 60 && nowMinutes <= to * 60 && (
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-primary" style={{ top: ((nowMinutes - from * 60) / 60) * HOUR_PX }} />
                )}
                {items.map((b) => {
                  const p = lanes.get(b.id) ?? { lane: 0, lanes: 1 };
                  const top = ((b.startMinutes - from * 60) / 60) * HOUR_PX;
                  const height = Math.max((b.durationMinutes / 60) * HOUR_PX - 2, 22);
                  return (
                    <Link
                      key={b.id}
                      href={hrefFor(b.id)}
                      scroll={false}
                      data-booking={b.id}
                      aria-label={describe(b)}
                      title={describe(b)}
                      className={cn(
                        "absolute z-10 overflow-hidden rounded-md border border-l-4 px-1.5 py-1 text-[11px] leading-tight shadow-xs outline-none hover:ring-2 hover:ring-primary/40 focus-visible:ring-[3px] focus-visible:ring-ring",
                        tone[b.status],
                      )}
                      style={{ top: top + 1, height, left: `calc(${(p.lane / p.lanes) * 100}% + 2px)`, width: `calc(${100 / p.lanes}% - 4px)` }}
                    >
                      {height < 36 ? (
                        <span className="block truncate font-medium"><span className="tabular-nums">{b.startTime}</span> {b.title}</span>
                      ) : (
                        <>
                          <span className="block font-medium tabular-nums">{b.startTime}</span>
                          <span className="block truncate font-medium">{b.title}</span>
                        </>
                      )}
                      {height > 44 && <span className="block truncate opacity-80">{b.entity.name}</span>}
                      {height > 60 && b.resource && <span className="block truncate opacity-70">{b.resource}</span>}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Agenda (phones) */}
      <ol className="grid gap-4 md:hidden">
        {days.map((d) => {
          const items = byDay.get(d) ?? [];
          return (
            <li key={d}>
              <h2 className={cn("mb-2 text-sm font-semibold", d === today && "text-primary")}>
                {dayLabel(d, "long")}{d === today && " · Today"}
              </h2>
              {items.length === 0 ? (
                <Link href={newHref(d, "09:00")} scroll={false} className="block rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">{emptyLabel}</Link>
              ) : (
                <ul className="grid gap-2">
                  {items.map((b) => (
                    <li key={b.id}>
                      <Link href={hrefFor(b.id)} scroll={false} data-booking={b.id} aria-label={describe(b)} className={cn("flex gap-3 rounded-lg border border-l-4 px-3 py-2 text-sm", tone[b.status])}>
                        <span className="w-12 shrink-0 font-medium tabular-nums">{b.startTime}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{b.title}</span>
                          <span className="block truncate text-xs opacity-80">{b.entity.name}{b.resource ? ` · ${b.resource}` : ""}</span>
                        </span>
                        <span className="shrink-0 text-xs opacity-80">{BOOKING_STATUS_LABEL[b.status]}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
