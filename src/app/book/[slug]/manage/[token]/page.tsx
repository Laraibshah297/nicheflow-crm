import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { CalendarPlus } from "lucide-react";
import { CancelBooking } from "@/components/booking-page/cancel-booking";
import { ConfirmBooking } from "@/components/booking-page/confirm-booking";
import { PublicBookingService } from "@/server/services/public-booking.service";

type Props = { params: Promise<{ slug: string; token: string }> };

const load = cache((token: string) => PublicBookingService.manage(token));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const b = await load((await params).token);
  return { title: b ? `Your ${b.bookingNoun.toLowerCase()} · ${b.workspace}` : "Not found", robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; cls: string }> = {
  SCHEDULED: { label: "Awaiting confirmation", cls: "bg-amber-100 text-amber-900" },
  CONFIRMED: { label: "Confirmed", cls: "bg-lime-100 text-lime-900" },
  COMPLETED: { label: "Completed", cls: "bg-neutral-200 text-neutral-800" },
  CANCELLED: { label: "Cancelled", cls: "bg-neutral-200 text-neutral-800" },
  NO_SHOW: { label: "Missed", cls: "bg-neutral-200 text-neutral-800" },
};

/** The client's manage link (emailed). The 256-bit token is the only credential. */
export default async function ManageBookingPage({ params }: Props) {
  const { slug, token } = await params;
  const b = await load(token);
  if (!b || b.slug !== slug) notFound();
  const st = STATUS[b.status] ?? STATUS.SCHEDULED;
  const lower = b.bookingNoun.toLowerCase();
  return (
    <div className="min-h-screen bg-neutral-100 text-neutral-900" style={{ colorScheme: "light" }}>
      <main className="mx-auto max-w-xl px-4 py-8 sm:py-12">
        <p className="text-sm font-medium text-neutral-500">{b.workspace}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Your {lower}</h1>
        <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{b.title}</h2>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${st.cls}`} data-manage-status={b.status}>{st.label}</span>
          </div>
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-neutral-500">When</dt><dd className="font-medium">{b.when}</dd>
            <dt className="text-neutral-500">Length</dt><dd>{b.durationMinutes} min</dd>
            <dt className="text-neutral-500">Name</dt><dd>{b.name}</dd>
          </dl>
          {b.confirmable && (
            <p className="mt-5 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Please confirm you can make it, or cancel if you can&apos;t.</p>
          )}
          {(b.confirmable || b.upcoming) && (
            <div className="mt-5 flex flex-wrap items-start gap-2">
              {b.confirmable && <ConfirmBooking token={token} />}
              {b.upcoming && (
                <a href={`/book/${slug}/manage/${token}/calendar.ics`} className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium hover:bg-neutral-50" data-manage-calendar>
                  <CalendarPlus className="size-4" aria-hidden /> Add to calendar
                </a>
              )}
            </div>
          )}
          {b.cancellable ? (
            <CancelBooking token={token} noun={b.bookingNoun} />
          ) : b.status === "CANCELLED" && b.bookingPageOpen ? (
            <p className="mt-5 text-sm">
              <Link href={`/book/${b.slug}`} className="font-medium underline underline-offset-2">Book another time</Link>
            </p>
          ) : null}
        </section>
        <p className="mt-8 text-center text-xs text-neutral-500">Booking by NicheFlow</p>
      </main>
    </div>
  );
}
