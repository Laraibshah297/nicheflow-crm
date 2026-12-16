import { NextResponse, type NextRequest } from "next/server";
import { toActionError } from "@/server/actions/_result";
import { requireTenantForAction } from "@/server/auth/context";
import { DealService } from "@/server/services/deal.service";

const STATUS: Record<string, number> = { UNAUTHENTICATED: 401, FORBIDDEN: 404, NOT_FOUND: 404, VALIDATION: 400 };

/**
 * Board JSON for the Kanban's TanStack Query refetches (session-authenticated, same-origin).
 * Same filters as the page: ?pipeline, ?q, ?owner=me, ?f.<key>[.gte|.lte].
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const ctx = await requireTenantForAction((await params).slug);
    const board = await DealService.board(ctx, Object.fromEntries(req.nextUrl.searchParams));
    if (!board) return NextResponse.json({ error: "No pipeline" }, { status: 404 });
    return NextResponse.json(board, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    const err = toActionError(e);
    return NextResponse.json({ error: err.error }, { status: STATUS[err.code ?? ""] ?? 500 });
  }
}
