"use server";

import { AuthError } from "next-auth";
import { signIn, signOut } from "@/auth";
import type { ActionResult } from "@/lib/utils";
import { AuthService, signInSchema, signUpSchema } from "@/server/services/auth.service";
import { toActionError } from "./_result";

/**
 * Only allow same-site redirects (prevents open redirects via callbackUrl).
 * Auth.js passes absolute URLs; we keep just path + query, so another host can never be targeted.
 */
function safeRedirect(url: unknown): string {
  if (typeof url !== "string" || !url) return "/app";
  try {
    const u = new URL(url, "http://local.invalid");
    const path = u.pathname + u.search;
    return path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/login") ? path : "/app";
  } catch {
    return "/app";
  }
}

/** `signIn(..., { redirect: false })` reports some failures in the returned URL instead of throwing. */
async function credentialsSignIn(email: string, password: string): Promise<boolean> {
  const result: unknown = await signIn("credentials", { email, password, redirect: false });
  return !(typeof result === "string" && /[?&]error=/.test(result));
}

export async function signUpAction(input: unknown, callbackUrl?: string): Promise<ActionResult<{ redirectTo: string }>> {
  try {
    const data = signUpSchema.parse(input);
    await AuthService.register(data);
    if (!(await credentialsSignIn(data.email, data.password))) {
      return { ok: false, error: "Account created, but sign-in failed. Please log in." };
    }
    // From an invite link the user joins that workspace instead of creating one.
    return { ok: true, data: { redirectTo: callbackUrl ? safeRedirect(callbackUrl) : "/onboarding" } };
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, error: "Account created, but sign-in failed. Please log in." };
    return toActionError(e);
  }
}

export async function signInAction(input: unknown, callbackUrl?: string): Promise<ActionResult<{ redirectTo: string }>> {
  try {
    const data = signInSchema.parse(input);
    if (!(await credentialsSignIn(data.email, data.password))) {
      return { ok: false, code: "UNAUTHENTICATED", error: "Incorrect email or password." };
    }
    return { ok: true, data: { redirectTo: safeRedirect(callbackUrl) } };
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, code: "UNAUTHENTICATED", error: "Incorrect email or password." };
    return toActionError(e);
  }
}

export async function googleSignInAction(callbackUrl?: string) {
  await signIn("google", { redirectTo: safeRedirect(callbackUrl) });
}

export async function signOutAction() {
  await signOut({ redirectTo: "/login" });
}
