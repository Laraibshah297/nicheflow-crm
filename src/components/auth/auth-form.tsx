"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm, type DefaultValues, type FieldValues, type Path, type Resolver } from "react-hook-form";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/utils";

type FieldSpec<T> = { name: Path<T>; label: string; type?: string; autoComplete?: string; placeholder?: string };

/** Generic RHF + Zod auth form that submits to a server action returning { redirectTo }. */
export function AuthForm<T extends FieldValues>({
  schema,
  fields,
  submitLabel,
  action,
  defaultValues,
}: {
  schema: z.ZodType<T, T>;
  fields: FieldSpec<T>[];
  submitLabel: string;
  action: (values: T) => Promise<ActionResult<{ redirectTo: string }>>;
  defaultValues?: DefaultValues<T>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<T, unknown, T>({ resolver: zodResolver(schema as z.ZodType<T, T>) as Resolver<T, unknown, T>, defaultValues });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) => {
    setFormError(null);
    startTransition(async () => {
      const res = await action(values);
      if (res.ok) {
        router.push(res.data.redirectTo);
        router.refresh();
        return;
      }
      setFormError(res.error);
      for (const [name, msgs] of Object.entries(res.fieldErrors ?? {})) {
        form.setError(name as Path<T>, { message: msgs[0] });
      }
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {fields.map((f) => {
        const err = errors[f.name]?.message as string | undefined;
        return (
          <FormField key={f.name} id={f.name} label={f.label} error={err}>
            <Input
              id={f.name}
              type={f.type ?? "text"}
              autoComplete={f.autoComplete}
              placeholder={f.placeholder}
              aria-invalid={Boolean(err)}
              aria-describedby={err ? `${f.name}-error` : undefined}
              {...form.register(f.name)}
            />
          </FormField>
        );
      })}
      {formError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {pending && <Loader2 className="animate-spin" />} {submitLabel}
      </Button>
    </form>
  );
}
