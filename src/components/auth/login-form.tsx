"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { signInSchema } from "@/lib/validation/auth";
import { signInAction } from "@/server/actions/auth.actions";

/**
 * Email + password, then, for accounts with two-factor sign-in, a second step asking for the
 * authenticator (or recovery) code. The password stays in memory only for that second request.
 */
export function LoginForm({ callbackUrl }: { callbackUrl?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState({ email: "", password: "", code: "" });
  const [step, setStep] = useState<"password" | "code">("password");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const input = step === "code" ? values : { email: values.email, password: values.password };
    const parsed = signInSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    if (step === "code" && values.code.trim().length < 6) {
      setErrors({ code: "Enter the 6-digit code" });
      return;
    }
    setErrors({});
    startTransition(async () => {
      const res = await signInAction(parsed.data, callbackUrl);
      if (res.ok) {
        router.push(res.data.redirectTo);
        router.refresh();
        return;
      }
      if (res.code === "2FA_REQUIRED") {
        if (step === "code") setFormError(res.error);
        setStep("code");
        setValues((v) => ({ ...v, code: "" }));
        setTimeout(() => codeRef.current?.focus(), 0);
        return;
      }
      setFormError(res.error);
    });
  }

  const field = (name: "email" | "password" | "code") => ({
    id: name,
    value: values[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [name]: e.target.value })),
    "aria-invalid": Boolean(errors[name]),
    "aria-describedby": errors[name] ? `${name}-error` : undefined,
  });

  return (
    <form onSubmit={submit} noValidate className="grid gap-4" data-login-step={step}>
      {step === "password" ? (
        <>
          <FormField id="email" label="Email" error={errors.email}>
            <Input type="email" autoComplete="email" placeholder="you@company.com" {...field("email")} />
          </FormField>
          <FormField id="password" label="Password" error={errors.password}>
            <Input type="password" autoComplete="current-password" {...field("password")} />
          </FormField>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Two-factor sign-in is on for <span className="font-medium text-foreground">{values.email}</span>. Open your
            authenticator app and enter the code for NicheFlow.
          </p>
          <FormField id="code" label="Authentication code" error={errors.code} hint="Lost your phone? Enter one of your recovery codes instead.">
            <Input ref={codeRef} inputMode="text" autoComplete="one-time-code" placeholder="123 456" maxLength={20} {...field("code")} />
          </FormField>
        </>
      )}
      {formError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {pending && <Loader2 className="animate-spin" />} {step === "code" ? "Verify and sign in" : "Sign in"}
      </Button>
      {step === "code" && (
        <button
          type="button"
          className="justify-self-start text-sm text-muted-foreground hover:text-foreground hover:underline"
          onClick={() => {
            setStep("password");
            setValues({ email: values.email, password: "", code: "" });
            setFormError(null);
          }}
        >
          Use a different account
        </button>
      )}
    </form>
  );
}
