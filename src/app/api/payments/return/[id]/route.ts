import { NextResponse } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { appLink } from "@/lib/email";
import { PaymentService } from "@/server/services/payment.service";
import { RateLimiter } from "@/server/services/rate-limit.service";

export const dynamic = "force-dynamic";

/**
 * Where Stripe Checkout and PayPal send the payer back (docs/02 §6m). Confirms the payment with the
 * provider (PayPal orders are captured here), then lands on the share page or the plan page.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cancelled = new URL(req.url).searchParams.get("cancel") === "1";
  if (!(await RateLimiter.hit(`payment-return:${clientIp(req.headers)}`, 60, 60_000)).ok) {
    return new NextResponse("Too many requests. Wait a minute and reload.", { status: 429 });
  }
  const path = await PaymentService.returnPath(id, cancelled);
  const res = NextResponse.redirect(appLink(path), 303);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}
