import NextAuth from "next-auth";
import { authConfig } from "@/auth.config";

/** Cheap, edge-safe check: session presence only. Membership/RBAC is enforced by requireTenant(). */
export default NextAuth(authConfig).auth;

export const config = {
  matcher: ["/app/:path*", "/onboarding/:path*", "/w/:path*", "/print/:path*", "/account/:path*", "/account", "/admin", "/login", "/signup"],
};
