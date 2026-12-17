import type { NextAuthConfig } from "next-auth";

/**
 * Edge-safe Auth.js config used by middleware. Must NOT import Prisma, bcrypt or anything Node-only.
 * Providers are added in `src/auth.ts`.
 */
const PROTECTED = ["/app", "/onboarding", "/w/", "/print/", "/account", "/admin"];

export const authConfig = {
  pages: { signIn: "/login" },
  session: { strategy: "jwt" },
  providers: [],
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const loggedIn = Boolean(auth?.user);
      const path = nextUrl.pathname;
      if (PROTECTED.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : `${p}/`))) {
        return loggedIn; // false → redirect to pages.signIn with callbackUrl
      }
      // Signed-in visitors on /login and /signup are sent on by those pages themselves (Node side),
      // not here: the edge can't see a revoked session (password reset), and bouncing a stale
      // cookie to /app would loop with the page's redirect back to /login.
      return true;
    },
    jwt({ token, user }) {
      if (user?.id) token.uid = user.id;
      return token;
    },
    session({ session, token }) {
      if (typeof token.uid === "string" && session.user) session.user.id = token.uid;
      return session;
    },
  },
} satisfies NextAuthConfig;
