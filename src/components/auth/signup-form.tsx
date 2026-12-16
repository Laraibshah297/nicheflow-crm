"use client";

import { signUpSchema, type SignUpInput } from "@/lib/validation/auth";
import { signUpAction } from "@/server/actions/auth.actions";
import { AuthForm } from "./auth-form";

export function SignUpForm({ callbackUrl }: { callbackUrl?: string }) {
  return (
    <AuthForm<SignUpInput>
      schema={signUpSchema}
      submitLabel="Create account"
      action={(v) => signUpAction(v, callbackUrl)}
      fields={[
        { name: "name", label: "Your name", autoComplete: "name" },
        { name: "email", label: "Work email", type: "email", autoComplete: "email", placeholder: "you@company.com" },
        { name: "password", label: "Password", type: "password", autoComplete: "new-password", placeholder: "At least 8 characters" },
      ]}
    />
  );
}
