import { NextResponse, type NextRequest } from "next/server";
import { toActionError } from "@/server/actions/_result";
import { requireTenantForAction } from "@/server/auth/context";
import { SearchService } from "@/server/services/search.service";

/** ⌘K search (session-authenticated, same-origin): `?q=` → `{ query, hits }`. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const ctx = await requireTenantForAction((await params).slug);
    const result = await SearchService.search(ctx, req.nextUrl.searchParams.get("q") ?? "");
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    const err = toActionError(e);
    return NextResponse.json({ error: err.error }, { status: err.code === "UNAUTHENTICATED" ? 401 : 404 });
  }
}
