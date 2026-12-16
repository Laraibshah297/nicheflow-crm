"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import type { ActionResult } from "@/lib/utils";
import { InvoiceService } from "@/server/services/invoice.service";
import { kickDispatchers } from "./_dispatch";
import { toActionError } from "./_result";

/**
 * Public (no session): a client accepts or declines a quote from its share link. The token is the
 * only credential; rate limited per IP in the service.
 */
export async function respondToQuoteAction(token: string, input: unknown): Promise<ActionResult<{ status: "ACCEPTED" | "DECLINED"; number: string }>> {
  try {
    const data = await InvoiceService.respond(String(token), input, clientIp(await headers()));
    kickDispatchers();
    return { ok: true, data };
  } catch (e) {
    return toActionError(e);
  }
}
