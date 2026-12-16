import { NextResponse, type NextRequest } from "next/server";
import { toActionError } from "@/server/actions/_result";
import { requireTenantForAction } from "@/server/auth/context";
import { NotificationService } from "@/server/services/notification.service";

/** Bell (session-authenticated, same-origin): `?limit=` (≤ 30) → `{ unread, items, nextCursor }`, own notifications only. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const ctx = await requireTenantForAction((await params).slug);
    const limit = Math.min(Number(req.nextUrl.searchParams.get("limit")) || 10, 30);
    const result = await NotificationService.list(ctx, { limit });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    const err = toActionError(e);
    return NextResponse.json({ error: err.error }, { status: err.code === "UNAUTHENTICATED" ? 401 : 404 });
  }
}
