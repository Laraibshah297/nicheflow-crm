import { NextResponse } from "next/server";
import { PaymentService } from "@/server/services/payment.service";

export const dynamic = "force-dynamic";

/** A workspace's own Stripe webhook (invoice payments), signed with the secret saved in Settings → Payments. */
export async function POST(req: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  const res = await PaymentService.stripeWebhook(await req.text(), req.headers.get("stripe-signature"), tenantId);
  return NextResponse.json({ received: res.ok }, { status: res.ok ? 200 : 400 });
}
