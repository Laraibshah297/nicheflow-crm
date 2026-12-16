import { auditRepository } from "@/server/repositories/audit.repository";
import type { Tx } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { toJson } from "./webhook-outbox";

const REDACT = /secret|password|token|hash/i;

/** Shallow diff `{ field: [before, after] }`, secrets redacted. Nested customData is diffed per key. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    // A missing key and an explicit null both mean "no value".
    const a = before[k] ?? null;
    const b = after[k] ?? null;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    out[k] = REDACT.test(k) ? ["[redacted]", "[redacted]"] : [a, b];
  }
  return out;
}

export const AuditService = {
  record(
    tx: Tx,
    ctx: ServiceContext,
    entry: { action: string; resourceType: string; resourceId: string; changes?: Record<string, unknown> },
  ) {
    return auditRepository.record(tx, ctx.tenantId, {
      actorId: ctx.membershipId,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      changes: toJson(entry.changes ?? {}),
    });
  },
  /** No member acted (a client on a public page, a scheduled job): `actorId` is null. */
  recordSystem(tx: Tx, tenantId: string, entry: { action: string; resourceType: string; resourceId: string; changes?: Record<string, unknown> }) {
    return auditRepository.record(tx, tenantId, {
      actorId: null,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      changes: toJson(entry.changes ?? {}),
    });
  },
};
