import { NextResponse, type NextRequest } from "next/server";
import { toActionError } from "@/server/actions/_result";
import { requireTenantForAction } from "@/server/auth/context";
import { ExportService, isExportResource } from "@/server/services/export.service";

const STATUS: Record<string, number> = { UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400 };

/**
 * CSV download (session-authenticated, same-origin). Takes the same URL params as the list page it
 * sits on, so "Export" exports what you are looking at. Streams page by page; MANAGER+ only.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string; resource: string }> }) {
  const { slug, resource } = await params;
  if (!isExportResource(resource)) return NextResponse.json({ error: "Unknown export" }, { status: 404 });
  let rows: AsyncGenerator<string>;
  let filename: string;
  try {
    const ctx = await requireTenantForAction(slug);
    ({ rows } = await ExportService.prepare(ctx, resource, Object.fromEntries(req.nextUrl.searchParams)));
    filename = ExportService.filename(ctx, resource);
  } catch (e) {
    const err = toActionError(e);
    return NextResponse.json({ error: err.error }, { status: STATUS[err.code ?? ""] ?? 500 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await rows.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (e) {
        console.error("[export] failed", resource, e);
        controller.error(e);
      }
    },
    async cancel() {
      await rows.return(undefined);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
