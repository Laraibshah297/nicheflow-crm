"use client";

import { forgotPasswordSchema, resetPasswordSchema, type ForgotPasswordInput, type ResetPasswordInput } from "@/lib/validation/auth";
import { requestPasswordResetAction, resetPasswordAction } from "@/server/actions/auth.actions";
import { AuthForm } from "./auth-form";

export function ForgotPasswordForm({ email }: { email?: string }) {
  return (
    <AuthForm<ForgotPasswordInput>
      schema={forgotPasswordSchema}
      submitLabel="Email me a reset link"
      action={requestPasswordResetAction}
      defaultValues={email ? { email } : undefined}
      fields={[{ name: "email", label: "Email", type: "email", autoComplete: "email", placeholder: "you@company.com" }]}
    />
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  return (
    <AuthForm<ResetPasswordInput>
      schema={resetPasswordSchema}
      submitLabel="Set new password"
      action={(v) => resetPasswordAction(token, v)}
      fields={[
        { name: "password", label: "New password", type: "password", autoComplete: "new-password" },
        { name: "confirm", label: "Repeat new password", type: "password", autoComplete: "new-password" },
      ]}
    />
  );
}
