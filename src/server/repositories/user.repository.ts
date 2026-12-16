import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

/** Users are global (not tenant-scoped). */
export const userRepository = {
  findByEmail(email: string) {
    return prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  },
  findById(id: string) {
    return prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, image: true } });
  },
  create(data: { name: string; email: string; passwordHash: string }) {
    return prisma.user.create({ data: { ...data, email: data.email.toLowerCase() } });
  },
  /** Checked on every session read (src/auth.ts) — null when the user no longer exists. */
  async sessionVersion(id: string) {
    const u = await prisma.user.findUnique({ where: { id }, select: { sessionVersion: true } });
    return u?.sessionVersion ?? null;
  },
  /** New password + bumped session version, which signs the user out everywhere else. */
  setPassword(tx: Tx, id: string, passwordHash: string) {
    return tx.user.update({ where: { id }, data: { passwordHash, sessionVersion: { increment: 1 } }, select: { id: true, email: true, name: true, sessionVersion: true } });
  },
};

/** Auth.js adapter lives in the infrastructure layer with the other Prisma access. */
export const authAdapter = PrismaAdapter(prisma);
