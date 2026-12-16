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
