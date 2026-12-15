import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** A Prisma interactive-transaction client. Services pass this through to repositories. */
export type Tx = Prisma.TransactionClient;

/** Run `fn` in one DB transaction. Services use this instead of importing Prisma. */
export function withTransaction<T>(fn: (tx: Tx) => Promise<T>, opts?: { timeoutMs?: number }): Promise<T> {
  return prisma.$transaction(fn, { timeout: opts?.timeoutMs ?? 30_000, maxWait: 10_000 });
}
