import { PublicBookingService } from "@/server/services/public-booking.service";

export const dynamic = "force-dynamic";

/** "Add to calendar" for the booking behind a manage link (public; the token is the credential). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await params;
  const cal = await PublicBookingService.calendar(token);
  if (!cal || cal.slug !== slug) return new Response("Not found", { status: 404 });
  return new Response(cal.body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${cal.filename}"`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}
