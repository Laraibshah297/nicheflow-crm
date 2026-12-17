import { NextResponse } from "next/server";
import { PaymentService } from "@/server/services/payment.service";

export const dynamic = "force-dynamic";

/** The platform's Stripe webhook (plan payments), signed with STRIPE_WEBHOOK_SECRET (docs/06 §7). */
export async function POST(req: Request) {
  const res = await PaymentService.stripeWebhook(await req.text(), req.headers.get("stripe-signature"), null);
  return NextResponse.json({ received: res.ok }, { status: res.ok ? 200 : 400 });
}
