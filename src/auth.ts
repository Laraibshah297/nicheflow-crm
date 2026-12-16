import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { authConfig } from "@/auth.config";
import { clientIp } from "@/lib/client-ip";
import { authAdapter } from "@/server/repositories/user.repository";
import { AuthService } from "@/server/services/auth.service";

/** Thrown after too many failed attempts; the login form shows a "try again later" message. */
export class TooManyAttempts extends CredentialsSignin {
  code = "rate_limited";
}

/** Google is enabled only when both credentials are configured (docs/06 §1). */
export const googleEnabled = Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: authAdapter,
  callbacks: {
    ...authConfig.callbacks,
    /**
     * Node-side only (middleware keeps the edge-safe callback): stamp the user's session version
     * into the JWT at sign-in and reject tokens whose stamp is stale — a password reset bumps the
     * version and so signs the user out on every other device. Returning null clears the cookie.
     */
    async jwt({ token, user }) {
      if (user?.id) {
        token.uid = user.id;
        token.sv = (await AuthService.currentSessionVersion(user.id)) ?? 0;
        return token;
      }
      if (typeof token.uid !== "string") return token;
      return (await AuthService.sessionValid(token.uid, typeof token.sv === "number" ? token.sv : 0)) ? token : null;
    },
  },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: async (credentials, request) => {
        const email = String(credentials?.email ?? "").trim().toLowerCase();
        const ip = clientIp(request.headers);
        if (await AuthService.loginBlocked(email, ip)) throw new TooManyAttempts();
        const user = await AuthService.verifyCredentials(email, String(credentials?.password ?? ""));
        if (!user) {
          await AuthService.recordLoginFailure(email, ip);
          return null;
        }
        await AuthService.clearLoginFailures(email);
        return user;
      },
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
