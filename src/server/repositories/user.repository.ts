import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/prisma";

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
};

/** Auth.js adapter lives in the infrastructure layer with the other Prisma access. */
export const authAdapter = PrismaAdapter(prisma);
