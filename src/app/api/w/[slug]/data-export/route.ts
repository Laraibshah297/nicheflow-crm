import { NextResponse } from "next/server";
import { toActionError } from "@/server/actions/_result";
import { requireTenantForAction } from "@/server/auth/context";
import { WorkspaceAdminService } from "@/server/services/workspace-admin.service";

/** Owner's full data export (JSON, streamed). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  let ctx: Awaited<ReturnType<typeof requireTenantForAction>>;
  try {
    ctx = await requireTenantForAction((await params).slug);
    WorkspaceAdminService.assertCanExport(ctx);
  } catch (e) {
    const err = toActionError(e);
    return NextResponse.json({ error: err.error }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
  }
  const chunks = WorkspaceAdminService.exportAll(ctx);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (e) {
        console.error("[data-export] failed", e);
        controller.error(e);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ctx.slug}-export-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
