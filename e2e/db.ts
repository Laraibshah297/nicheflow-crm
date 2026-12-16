import "dotenv/config";
import { PrismaClient } from "@prisma/client";

/**
 * Direct DB access for e2e setup and for reading what the app "sent" (the email outbox), since
 * no real inbox exists in tests. Same DATABASE_URL as the server under test.
 */
export const db = new PrismaClient();

/** The newest email to `to` of `kind`, waiting briefly for the transaction to land. */
export async function latestEmail(to: string, kind: string, timeoutMs = 5_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const m = await db.emailMessage.findFirst({ where: { to, kind }, orderBy: { createdAt: "desc" } });
    if (m || Date.now() > end) return m;
    await new Promise((r) => setTimeout(r, 200));
  }
}
