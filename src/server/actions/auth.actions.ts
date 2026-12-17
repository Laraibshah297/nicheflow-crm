"use server";

import { headers } from "next/headers";
import { AuthError, CredentialsSignin } from "next-auth";
import { signIn, signOut } from "@/auth";
import { clientIp } from "@/lib/client-ip";
import type { ActionResult } from "@/lib/utils";
import { AccountService } from "@/server/services/account.service";
import { AuthService, signInSchema, signUpSchema } from "@/server/services/auth.service";
import { kickDispatchers } from "./_dispatch";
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

const TOO_MANY = "Too many failed attempts for this account. Wait 15 minutes, or reset your password.";

type SignInOutcome = "ok" | "invalid" | "rate_limited" | "2fa_required" | "2fa_invalid";
const KNOWN: SignInOutcome[] = ["rate_limited", "2fa_required", "2fa_invalid"];
const outcomeOf = (code: string | undefined): SignInOutcome => (KNOWN.find((k) => k === code) ?? "invalid");

/** `signIn(..., { redirect: false })` reports some failures in the returned URL instead of throwing. */
async function credentialsSignIn(email: string, password: string, code?: string): Promise<SignInOutcome> {
  try {
    const result: unknown = await signIn("credentials", { email, password, ...(code ? { code } : {}), redirect: false });
    if (typeof result === "string" && /[?&]error=/.test(result)) return outcomeOf(/[?&]code=([\w-]+)/.exec(result)?.[1]);
    return "ok";
  } catch (e) {
    if (e instanceof CredentialsSignin) return outcomeOf(e.code);
    throw e;
  }
}

export async function signUpAction(input: unknown, callbackUrl?: string): Promise<ActionResult<{ redirectTo: string }>> {
  try {
    const data = signUpSchema.parse(input);
    if (!(await AuthService.signupAllowed(clientIp(await headers())))) {
      return { ok: false, error: "Too many sign-ups from your network. Try again in an hour." };
    }
    const user = await AuthService.register(data);
    await AccountService.sendVerification(user.id).catch(() => undefined);
    kickDispatchers();
    if ((await credentialsSignIn(data.email, data.password)) !== "ok") {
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
    const outcome = await credentialsSignIn(data.email, data.password, data.code);
    if (outcome === "rate_limited") return { ok: false, error: TOO_MANY };
    if (outcome === "2fa_required") return { ok: false, code: "2FA_REQUIRED", error: "Enter the 6-digit code from your authenticator app." };
    if (outcome === "2fa_invalid") return { ok: false, code: "2FA_REQUIRED", error: "That code didn't work. Use the newest code from your app, or a recovery code." };
    if (outcome !== "ok") return { ok: false, code: "UNAUTHENTICATED", error: "Incorrect email or password." };
    return { ok: true, data: { redirectTo: safeRedirect(callbackUrl) } };
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, code: "UNAUTHENTICATED", error: "Incorrect email or password." };
    return toActionError(e);
  }
}

/** Always the same answer, so the form can't be used to find out who has an account. */
export async function requestPasswordResetAction(input: unknown): Promise<ActionResult<{ redirectTo: string }>> {
  try {
    const r = await AuthService.requestPasswordReset(input, clientIp(await headers()));
    if (r.queued) kickDispatchers();
    return { ok: true, data: { redirectTo: "/forgot-password?sent=1" } };
  } catch (e) {
    return toActionError(e);
  }
}

/** New password from a reset link, then signs in on this device (every other session has ended). */
export async function resetPasswordAction(token: string, input: unknown): Promise<ActionResult<{ redirectTo: string }>> {
  try {
    const { password } = input && typeof input === "object" && "password" in input ? (input as { password: unknown }) : { password: "" };
    const { email } = await AuthService.resetPassword(String(token), input);
    kickDispatchers();
    const outcome = await credentialsSignIn(email, String(password));
    return { ok: true, data: { redirectTo: outcome === "ok" ? "/app" : "/login?reset=1" } };
  } catch (e) {
    if (e instanceof AuthError) return { ok: true, data: { redirectTo: "/login?reset=1" } };
    return toActionError(e);
  }
}

export async function googleSignInAction(callbackUrl?: string) {
  await signIn("google", { redirectTo: safeRedirect(callbackUrl) });
}

export async function signOutAction() {
  await signOut({ redirectTo: "/login" });
}
