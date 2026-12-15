"use client";

import { signInSchema, type SignInInput } from "@/lib/validation/auth";
import { signInAction } from "@/server/actions/auth.actions";
import { AuthForm } from "./auth-form";

export function LoginForm({ callbackUrl }: { callbackUrl?: string }) {
  return (
    <AuthForm<SignInInput>
      schema={signInSchema}
      submitLabel="Sign in"
      action={(v) => signInAction(v, callbackUrl)}
      fields={[
        { name: "email", label: "Email", type: "email", autoComplete: "email", placeholder: "you@company.com" },
        { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
      ]}
    />
  );
}
