import { redirect } from "next/navigation";
import { getUserId } from "@/server/auth/context";

/** Already signed in (a session that is still valid)? Then skip the auth page. */
export async function redirectIfSignedIn(callbackUrl?: string) {
  if (!(await getUserId())) return;
  const safe = typeof callbackUrl === "string" && callbackUrl.startsWith("/") && !callbackUrl.startsWith("//") && !callbackUrl.startsWith("/login");
  redirect(safe ? callbackUrl : "/app");
}
