"use client";

import { toNestErrors } from "@hookform/resolvers";
import { Loader2 } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { FormProvider, useForm, type FieldErrors, type Resolver } from "react-hook-form";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { CLINICAL_NICHES, CLINICAL_NOTICE } from "@/lib/constants";
import { can } from "@/lib/rbac";
import { buildEntityFormSchema, type EntityInput } from "@/lib/validation/records";
import { createEntityAction, updateEntityAction } from "@/server/actions/record.actions";
import { DynamicFieldRenderer } from "./dynamic-field-renderer";
import { fromFormValues, toFormValues } from "./field-values";

type FormValues = {
  kind: "PERSON" | "ORGANIZATION";
  name: string;
  email: string;
  phone: string;
  ownerId: string;
  tags: string;
  customData: Record<string, unknown>;
};

export type EntityFormInitial = {
  id: string;
  kind: "PERSON" | "ORGANIZATION";
  name: string;
  email: string | null;
  phone: string | null;
  ownerId: string | null;
  tags: string[];
  customData: Record<string, unknown>;
};

const parseTags = (s: string) =>
  Array.from(new Set(s.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))).slice(0, 20);

export function EntityForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: EntityFormInitial;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const { t, workspace, config, fieldsFor, role, niche } = useNiche();
  const fields = fieldsFor("ENTITY");
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const schema = useMemo(() => buildEntityFormSchema(fields), [fields]);
  const canReassign = !initial || can(role, "records.reassign");

  const toInput = (v: FormValues): EntityInput => ({
    kind: v.kind,
    name: v.name,
    email: v.email,
    phone: v.phone,
    ownerId: v.ownerId,
    tags: parseTags(v.tags),
    customData: fromFormValues(fields, v.customData),
  });

  /** Same schema as the server; Zod paths (e.g. "customData.tooth_numbers") become nested RHF errors. */
  const resolver: Resolver<FormValues> = (values, _ctx, options) => {
    const r = schema.safeParse(toInput(values));
    if (r.success) return { values, errors: {} };
    const flat: FieldErrors = {};
    for (const i of r.error.issues) {
      const path = i.path.join(".");
      flat[path] ??= { type: i.code, message: i.message };
    }
    return { values: {}, errors: toNestErrors(flat, options) };
  };

  const form = useForm<FormValues>({
    resolver,
    mode: "onTouched",
    defaultValues: {
      kind: initial?.kind ?? "PERSON",
      name: initial?.name ?? "",
      email: initial?.email ?? "",
      phone: initial?.phone ?? "",
      ownerId: initial?.ownerId ?? "",
      tags: initial?.tags.join(", ") ?? "",
      customData: toFormValues(fields, initial?.customData ?? {}),
    },
  });
  const { register, formState } = form;
  const err = (k: keyof FormValues) => formState.errors[k]?.message as string | undefined;

  const onSubmit = form.handleSubmit((values) => {
    setFormError(null);
    startTransition(async () => {
      const input = toInput(values);
      const res = initial ? await updateEntityAction(workspace.slug, initial.id, input) : await createEntityAction(workspace.slug, input);
      if (res.ok) return onSaved(res.data.id);
      setFormError(res.error);
      for (const [path, msgs] of Object.entries(res.fieldErrors ?? {})) {
        form.setError(path as keyof FormValues, { message: msgs[0] });
      }
    });
  });

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className="grid gap-6 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormField id="name" label="Name *" error={err("name")}>
              <Input id="name" autoFocus aria-invalid={!!err("name")} {...register("name")} />
            </FormField>
          </div>
          <FormField id="kind" label="Type">
            <NativeSelect id="kind" {...register("kind")}>
              <option value="PERSON">Person</option>
              <option value="ORGANIZATION">Organization</option>
            </NativeSelect>
          </FormField>
          <FormField id="ownerId" label="Owner" hint={canReassign ? undefined : "Only managers can reassign."}>
            <NativeSelect id="ownerId" disabled={!canReassign} {...register("ownerId")}>
              {!initial && <option value="">Me</option>}
              {config.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="email" label="Email" error={err("email")}>
            <Input id="email" type="email" autoComplete="off" aria-invalid={!!err("email")} {...register("email")} />
          </FormField>
          <FormField id="phone" label="Phone" error={err("phone")}>
            <Input id="phone" type="tel" placeholder="+92 300 1234567" aria-invalid={!!err("phone")} {...register("phone")} />
          </FormField>
          <div className="sm:col-span-2">
            <FormField id="tags" label="Tags" hint="Comma separated, e.g. vip, referral">
              <Input id="tags" {...register("tags")} />
            </FormField>
          </div>
        </div>

        {fields.length > 0 && (
          <div className="border-t pt-5">
            <h3 className="mb-4 text-sm font-semibold">{t("entity.singular")} details</h3>
            <DynamicFieldRenderer fields={fields} currency={workspace.currency} />
          </div>
        )}

        {CLINICAL_NICHES.includes(niche) && <p className="text-xs text-muted-foreground" data-clinical-notice>{CLINICAL_NOTICE}</p>}
        {formError && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{formError}</p>
        )}
        <div className="sticky bottom-0 -mx-5 -mb-5 flex justify-end gap-2 border-t bg-background px-5 py-3">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>Cancel</Button>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            {initial ? "Save changes" : t.action("add", "entity")}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
}
