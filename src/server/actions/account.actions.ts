"use server";

import { signOut } from "@/auth";
import type { ActionResult } from "@/lib/utils";
import { requireUserForAction } from "@/server/auth/context";
import { AccountService } from "@/server/services/account.service";
import { kickDispatchers } from "./_dispatch";
import { toActionError } from "./_result";

/** The signed-in person's own account. The user id always comes from the session. */
async function run<T>(fn: (userId: string) => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn(await requireUserForAction()) };
  } catch (e) {
    return toActionError(e);
  }
}

export async function updateProfileAction(input: unknown) {
  return run((uid) => AccountService.updateName(uid, input));
}

/** Every session ends, this one too; the client then goes to /login?changed=1. */
export async function changePasswordAction(input: unknown) {
  return run(async (uid) => {
    await AccountService.changePassword(uid, input);
    kickDispatchers();
    return { redirectTo: "/login?changed=1" };
  });
}

export async function resendVerificationAction() {
  return run(async (uid) => {
    const r = await AccountService.sendVerification(uid);
    if (r.sent) kickDispatchers();
    return r;
  });
}

export async function beginTotpAction() {
  return run((uid) => AccountService.beginTotp(uid));
}

export async function confirmTotpAction(input: unknown) {
  return run(async (uid) => {
    const r = await AccountService.confirmTotp(uid, input);
    kickDispatchers();
    return r;
  });
}

export async function regenerateRecoveryCodesAction(input: unknown) {
  return run((uid) => AccountService.regenerateRecoveryCodes(uid, input));
}

export async function disableTotpAction(input: unknown) {
  return run(async (uid) => {
    await AccountService.disableTotp(uid, input);
    kickDispatchers();
    return null;
  });
}

export async function signOutEverywhereAction() {
  const r = await run((uid) => AccountService.signOutEverywhere(uid));
  if (r.ok) await signOut({ redirectTo: "/login?signedout=1" });
  return r;
}

export async function deleteAccountAction(input: unknown) {
  const r = await run(async (uid) => {
    await AccountService.deleteAccount(uid, input);
    kickDispatchers();
    return null;
  });
  if (r.ok) await signOut({ redirectTo: "/?deleted=1" });
  return r;
}
