"use client";

import { Check, Copy, Download, Loader2, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/utils";
import {
  beginTotpAction,
  changePasswordAction,
  confirmTotpAction,
  deleteAccountAction,
  disableTotpAction,
  regenerateRecoveryCodesAction,
  resendVerificationAction,
  signOutEverywhereAction,
  updateProfileAction,
} from "@/server/actions/account.actions";

/** Small helper: run an action, keep field errors and a top-level message. */
function useSubmit() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  function submit<T>(fn: () => Promise<ActionResult<T>>, onOk: (data: T) => void) {
    setError(null);
    setFieldErrors({});
    start(async () => {
      const r = await fn();
      if (r.ok) return onOk(r.data);
      setError(r.error);
      setFieldErrors(Object.fromEntries(Object.entries(r.fieldErrors ?? {}).map(([k, v]) => [k, v[0] ?? ""])));
    });
  }
  return { pending, error, fieldErrors, submit };
}

const Alert = ({ children }: { children: React.ReactNode }) => (
  <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
    {children}
  </p>
);
const Saved = ({ children }: { children: React.ReactNode }) => (
  <p role="status" className="flex items-center gap-1.5 text-sm text-primary">
    <Check className="size-4" aria-hidden /> {children}
  </p>
);

export function ProfileForm({ name, email, verified }: { name: string; email: string; verified: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(name);
  const [saved, setSaved] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const s = useSubmit();
  return (
    <form
      noValidate
      className="grid gap-4"
      data-profile-form
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(false);
        s.submit(() => updateProfileAction({ name: value }), () => {
          setSaved(true);
          router.refresh();
        });
      }}
    >
      <FormField id="acct-name" label="Name" error={s.fieldErrors.name}>
        <Input id="acct-name" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="name" maxLength={80} />
      </FormField>
      <div className="grid gap-2">
        <span className="text-sm font-medium">Email</span>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{email}</span>
          {verified ? (
            <span className="rounded bg-accent px-1.5 py-0.5 text-xs text-accent-foreground" data-email-verified>
              Confirmed
            </span>
          ) : (
            <>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-700 dark:text-amber-300">Not confirmed</span>
              {sent ? (
                <span className="text-xs text-muted-foreground">{sent}</span>
              ) : (
                <button
                  type="button"
                  className="text-xs underline underline-offset-4"
                  onClick={async () => {
                    const r = await resendVerificationAction();
                    setSent(r.ok ? "Sent. Check your inbox." : r.error);
                  }}
                >
                  Send confirmation email
                </button>
              )}
            </>
          )}
        </div>
        <p className="text-xs text-muted-foreground">To change your email address, contact support.</p>
      </div>
      {s.error && <Alert>{s.error}</Alert>}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={s.pending}>
          {s.pending && <Loader2 className="animate-spin" />} Save
        </Button>
        {saved && <Saved>Saved</Saved>}
      </div>
    </form>
  );
}

export function PasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const router = useRouter();
  const [v, setV] = useState({ current: "", password: "", confirm: "" });
  const s = useSubmit();
  if (!hasPassword) {
    return (
      <p className="text-sm text-muted-foreground">
        You sign in with Google. To add a password as well, use{" "}
        <a href="/forgot-password" className="text-foreground underline underline-offset-4">
          Forgot password
        </a>{" "}
        with your email address.
      </p>
    );
  }
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form
      noValidate
      className="grid gap-4"
      data-password-form
      onSubmit={(e) => {
        e.preventDefault();
        s.submit(() => changePasswordAction(v), (d) => {
          router.push(d.redirectTo);
          router.refresh();
        });
      }}
    >
      <FormField id="pw-current" label="Current password" error={s.fieldErrors.current}>
        <Input id="pw-current" type="password" autoComplete="current-password" value={v.current} onChange={set("current")} />
      </FormField>
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
        <FormField id="pw-new" label="New password" error={s.fieldErrors.password} hint="At least 8 characters.">
          <Input id="pw-new" type="password" autoComplete="new-password" value={v.password} onChange={set("password")} />
        </FormField>
        <FormField id="pw-confirm" label="Repeat new password" error={s.fieldErrors.confirm}>
          <Input id="pw-confirm" type="password" autoComplete="new-password" value={v.confirm} onChange={set("confirm")} />
        </FormField>
      </div>
      {s.error && <Alert>{s.error}</Alert>}
      <div>
        <Button type="submit" disabled={s.pending}>
          {s.pending && <Loader2 className="animate-spin" />} Change password
        </Button>
        <p className="mt-2 text-xs text-muted-foreground">You&apos;ll be signed out everywhere, this device included, and can sign in again with the new password.</p>
      </div>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = `NicheFlow recovery codes\nEach code works once.\n\n${codes.join("\n")}\n`;
  return (
    <div className="grid gap-4" data-recovery-codes>
      <p className="text-sm">
        <strong>Save these recovery codes now.</strong> Each one lets you sign in once if you lose your phone. They won&apos;t be shown
        again.
      </p>
      <ul className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/40 p-4 font-mono text-sm sm:grid-cols-5">
        {codes.map((c) => (
          <li key={c} data-recovery-code>
            {c}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard?.writeText(text).catch(() => undefined);
            setCopied(true);
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
        </Button>
        <Button type="button" variant="outline" asChild>
          <a href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`} download="nicheflow-recovery-codes.txt">
            <Download /> Download
          </a>
        </Button>
        <Button type="button" onClick={onDone} data-recovery-done>
          I&apos;ve saved them
        </Button>
      </div>
    </div>
  );
}

export function TwoFactorPanel({ enabled, recoveryCodesLeft }: { enabled: boolean; recoveryCodesLeft: number }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"idle" | "disable" | "regen">("idle");
  const [password, setPassword] = useState("");
  const s = useSubmit();
  const done = () => {
    setCodes(null);
    setSetup(null);
    setMode("idle");
    setCode("");
    setPassword("");
    router.refresh();
  };

  if (codes) return <RecoveryCodes codes={codes} onDone={done} />;

  if (!enabled && !setup) {
    return (
      <div className="grid gap-3" data-2fa="off">
        <p className="text-sm text-muted-foreground">
          Ask for a code from an authenticator app (Google Authenticator, 1Password, Authy, Microsoft Authenticator) when you sign in
          with your password. Recommended for owners and admins.
        </p>
        {s.error && <Alert>{s.error}</Alert>}
        <div>
          <Button type="button" disabled={s.pending} onClick={() => s.submit(() => beginTotpAction(), (d) => setSetup(d))} data-2fa-start>
            {s.pending && <Loader2 className="animate-spin" />} Set up two-factor sign-in
          </Button>
        </div>
      </div>
    );
  }

  if (!enabled && setup) {
    return (
      <form
        noValidate
        className="grid gap-5"
        data-2fa="setup"
        onSubmit={(e) => {
          e.preventDefault();
          s.submit(() => confirmTotpAction({ code }), (d) => setCodes(d.recoveryCodes));
        }}
      >
        <ol className="grid gap-5 text-sm">
          <li className="grid gap-3">
            <span>1. Scan this QR code with your authenticator app.</span>
            {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL generated on the server */}
            <img src={setup.qrDataUrl} alt="QR code for your authenticator app" width={180} height={180} className="rounded-lg bg-white p-2" />
            <span className="text-muted-foreground">
              Can&apos;t scan? Enter this key instead:{" "}
              <code className="break-all rounded bg-muted px-1.5 py-0.5 text-foreground" data-2fa-secret>
                {setup.secret.replace(/(.{4})/g, "$1 ").trim()}
              </code>
            </span>
          </li>
          <li className="grid gap-2">
            <span>2. Enter the 6-digit code the app shows.</span>
            <FormField id="totp-code" label="Code" error={s.fieldErrors.code}>
              <Input id="totp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} className="max-w-40" />
            </FormField>
          </li>
        </ol>
        {s.error && <Alert>{s.error}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" disabled={s.pending} data-2fa-confirm>
            {s.pending && <Loader2 className="animate-spin" />} Turn on
          </Button>
          <Button type="button" variant="ghost" onClick={() => setSetup(null)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="grid gap-4" data-2fa="on">
      <p className="flex items-center gap-2 text-sm">
        <ShieldCheck className="size-4 text-primary" aria-hidden /> Two-factor sign-in is on.{" "}
        <span className="text-muted-foreground" data-recovery-left>
          {recoveryCodesLeft} recovery code{recoveryCodesLeft === 1 ? "" : "s"} left.
        </span>
      </p>
      {mode === "idle" ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setMode("regen")}>
            New recovery codes
          </Button>
          <Button type="button" variant="outline" onClick={() => setMode("disable")} data-2fa-disable>
            Turn off
          </Button>
        </div>
      ) : (
        <form
          noValidate
          className="grid max-w-md gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (mode === "regen") s.submit(() => regenerateRecoveryCodesAction({ code }), (d) => setCodes(d.recoveryCodes));
            else s.submit(() => disableTotpAction({ password, code }), done);
          }}
        >
          {mode === "disable" && (
            <FormField id="2fa-off-pw" label="Password" error={s.fieldErrors.password}>
              <Input id="2fa-off-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </FormField>
          )}
          <FormField id="2fa-code" label={mode === "disable" ? "Code from your app, or a recovery code" : "Code from your app"} error={s.fieldErrors.code}>
            <Input id="2fa-code" autoComplete="one-time-code" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
          </FormField>
          {mode === "regen" && <p className="text-xs text-muted-foreground">Your old recovery codes stop working.</p>}
          {s.error && <Alert>{s.error}</Alert>}
          <div className="flex gap-2">
            <Button type="submit" disabled={s.pending} variant={mode === "disable" ? "destructive" : "default"} data-2fa-submit>
              {s.pending && <Loader2 className="animate-spin" />} {mode === "disable" ? "Turn off two-factor" : "Create new codes"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function SignOutEverywhere() {
  const s = useSubmit();
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">Lost a laptop or used a shared computer? End every session, this one included.</p>
      {s.error && <Alert>{s.error}</Alert>}
      <div>
        <Button type="button" variant="outline" disabled={s.pending} onClick={() => s.submit(() => signOutEverywhereAction(), () => undefined)} data-signout-all>
          {s.pending && <Loader2 className="animate-spin" />} Sign out everywhere
        </Button>
      </div>
    </div>
  );
}

export function DeleteAccount({ hasPassword, blockers }: { hasPassword: boolean; blockers: { name: string; slug: string }[] }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ password: "", confirm: "" });
  const s = useSubmit();
  if (blockers.length) {
    return (
      <div className="grid gap-2 text-sm" data-delete-blocked>
        <p>You&apos;re the only owner of these workspaces. Make someone else an owner, or delete the workspace, before deleting your account:</p>
        <ul className="list-disc pl-5">
          {blockers.map((b) => (
            <li key={b.slug}>
              <a className="underline underline-offset-4" href={`/w/${b.slug}/settings/members`}>
                {b.name}
              </a>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (!open) {
    return (
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">Deletes your login and removes you from every workspace. Records you owned stay in each workspace, unassigned.</p>
        <div>
          <Button type="button" variant="destructive" onClick={() => setOpen(true)} data-delete-account>
            Delete my account
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form
      noValidate
      className="grid max-w-md gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        s.submit(() => deleteAccountAction(v), () => undefined);
      }}
    >
      {hasPassword && (
        <FormField id="del-pw" label="Password" error={s.fieldErrors.password}>
          <Input id="del-pw" type="password" autoComplete="current-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />
        </FormField>
      )}
      <FormField id="del-confirm" label="Type DELETE to confirm" error={s.fieldErrors.confirm}>
        <Input id="del-confirm" value={v.confirm} onChange={(e) => setV({ ...v, confirm: e.target.value })} autoComplete="off" />
      </FormField>
      {s.error && <Alert>{s.error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" variant="destructive" disabled={s.pending || v.confirm !== "DELETE"} data-delete-confirm>
          {s.pending && <Loader2 className="animate-spin" />} Delete my account forever
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
