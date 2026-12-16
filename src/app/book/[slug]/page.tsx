import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { BookingWidget } from "@/components/booking-page/booking-widget";
import { PublicBookingService } from "@/server/services/public-booking.service";

type Props = { params: Promise<{ slug: string }> };

const load = cache(async (slug: string) => {
  try {
    return await PublicBookingService.page(slug);
  } catch {
    return null;
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await load((await params).slug);
  return p ? { title: `${p.title} · ${p.workspace}`, description: p.intro.slice(0, 160) || undefined } : { title: "Not found", robots: { index: false } };
}

export const dynamic = "force-dynamic";

/** Public booking page (docs/02 §6g): no session; 404 unless the workspace turned it on. */
export default async function PublicBookingPage({ params }: Props) {
  const { slug } = await params;
  const p = await load(slug);
  if (!p) notFound();
  return (
    <div className="min-h-screen bg-neutral-100 text-neutral-900" style={{ colorScheme: "light" }}>
      <main className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
        <header className="mb-6">
          <p className="text-sm font-medium text-neutral-500">{p.workspace}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl" data-book-title>{p.title}</h1>
          {p.intro && <p className="mt-2 whitespace-pre-line text-neutral-600">{p.intro}</p>}
        </header>
        {p.dates.length === 0 ? (
          <p className="rounded-xl border border-neutral-200 bg-white p-5 text-sm">No dates are open for booking right now. Please check back later.</p>
        ) : (
          <BookingWidget
            slug={p.slug} services={p.services} dates={p.dates} today={p.today} timezone={p.timezone}
            requirePhone={p.requirePhone} autoConfirm={p.autoConfirm} noun={p.bookingNoun}
          />
        )}
        <p className="mt-8 text-center text-xs text-neutral-500">Booking by NicheFlow</p>
      </main>
    </div>
  );
}
