import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import type { ActionResult } from "@/lib/utils";

/** Map any thrown error to an ActionResult. Never leak internals to the client. */
export function toActionError(e: unknown): Extract<ActionResult<never>, { ok: false }> {
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const i of e.issues) (fieldErrors[i.path.join(".") || "_"] ??= []).push(i.message);
    return { ok: false, code: "VALIDATION", error: "Please fix the highlighted fields.", fieldErrors };
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    const target = (e.meta?.target as string[] | undefined)?.join(", ") ?? "value";
    return { ok: false, code: "CONFLICT", error: `That ${target} is already taken.`, fieldErrors: { [target]: ["Already taken"] } };
  }
  if (e && typeof e === "object" && "code" in e && typeof e.code === "string" && e instanceof Error) {
    if (["FORBIDDEN", "UNAUTHENTICATED", "CONFLICT", "NOT_FOUND", "VALIDATION", "RATE_LIMITED"].includes(e.code)) {
      return { ok: false, code: e.code as "FORBIDDEN", error: e.message };
    }
  }
  console.error("[action] unexpected error", e);
  return { ok: false, error: "Something went wrong. Please try again." };
}
