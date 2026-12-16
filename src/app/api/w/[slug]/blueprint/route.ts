import { NextResponse } from "next/server";
import { csvFilename } from "@/lib/csv";
import { toActionError } from "@/server/actions/_result";
import { requireTenantForAction } from "@/server/auth/context";
import { BlueprintService } from "@/server/services/blueprint.service";

/** Workspace configuration as importable niche JSON (ADMIN+). Import it in onboarding → Custom. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const ctx = await requireTenantForAction((await params).slug);
    const { blueprint, omitted } = await BlueprintService.exportFromTenant(ctx);
    const filename = csvFilename([ctx.slug, "niche"], new Date().toISOString().slice(0, 10)).replace(/\.csv$/, ".nicheflow.json");
    return new NextResponse(JSON.stringify(blueprint, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        ...(omitted.length ? { "X-NicheFlow-Omitted": String(omitted.length) } : {}),
      },
    });
  } catch (e) {
    const err = toActionError(e);
    return NextResponse.json({ error: err.error }, { status: err.code === "UNAUTHENTICATED" ? 401 : 403 });
  }
}
