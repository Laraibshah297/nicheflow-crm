import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { authConfig } from "@/auth.config";
import { authAdapter } from "@/server/repositories/user.repository";
import { AuthService } from "@/server/services/auth.service";

/** Google is enabled only when both credentials are configured (docs/06 §1). */
export const googleEnabled = Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: authAdapter,
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: async (credentials) =>
        AuthService.verifyCredentials(String(credentials?.email ?? ""), String(credentials?.password ?? "")),
    }),
    ...(googleEnabled
      ? [
          Google({
            // Google only returns verified emails, so linking to an existing password account is safe.
            allowDangerousEmailAccountLinking: true,
          }),
        ]
      : []),
  ],
});
