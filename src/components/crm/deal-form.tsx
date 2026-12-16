"use client";

import { toNestErrors } from "@hookform/resolvers";
import { Loader2 } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { Controller, FormProvider, useForm, type FieldErrors, type Resolver } from "react-hook-form";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { can } from "@/lib/rbac";
import { buildDealFormSchema, type DealInput } from "@/lib/validation/deals";
import { createDealAction, updateDealAction } from "@/server/actions/deal.actions";
import { DynamicFieldRenderer } from "./dynamic-field-renderer";
import { EntityPicker } from "./entity-picker";
import { fromFormValues, toFormValues } from "./field-values";

type FormValues = {
  title: string;
  entityId: string;
  stageId: string;
  value: string;
  expectedCloseAt: string;
  ownerId: string;
  customData: Record<string, unknown>;
};

export type DealFormInitial = {
  id: string;
  title: string;
  entityId: string;
  entity: { name: string };
  stageId: string;
  value: number;
  expectedCloseAt: Date | string | null;
  ownerId: string | null;
  customData: Record<string, unknown>;
};

const dateOnly = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export function DealForm({
  initial,
  pipelineId,
  defaults,
  onSaved,
  onCancel,
}: {
  initial?: DealFormInitial;
  /** Pipeline whose stages are offered (the deal's own, or the board's for a new deal). */
  pipelineId: string;
  defaults?: { stageId?: string; entity?: { id: string; name: string } };
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const { t, workspace, config, fieldsFor, role } = useNiche();
  const fields = fieldsFor("DEAL");
  const stages = config.pipelines.find((p) => p.id === pipelineId)?.stages ?? [];
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [entityLabel, setEntityLabel] = useState(initial?.entity.name ?? defaults?.entity?.name ?? "");
  const schema = useMemo(() => buildDealFormSchema(fields), [fields]);
  const canReassign = !initial || can(role, "records.reassign");

  const toInput = (v: FormValues): DealInput => ({
    title: v.title,
    entityId: v.entityId,
    stageId: v.stageId,
    value: v.value,
    expectedCloseAt: v.expectedCloseAt,
    ownerId: v.ownerId,
    customData: fromFormValues(fields, v.customData),
  });

  /** Same schema as the server; Zod paths become nested RHF errors. */
  const resolver: Resolver<FormValues> = (values, _ctx, options) => {
    const r = schema.safeParse(toInput(values));
    if (r.success) return { values, errors: {} };
    const flat: FieldErrors = {};
    for (const i of r.error.issues) flat[i.path.join(".")] ??= { type: i.code, message: i.message };
    return { values: {}, errors: toNestErrors(flat, options) };
  };

  const form = useForm<FormValues>({
    resolver,
    mode: "onTouched",
    defaultValues: {
      title: initial?.title ?? "",
      entityId: initial?.entityId ?? defaults?.entity?.id ?? "",
      stageId: initial?.stageId ?? defaults?.stageId ?? stages.find((s) => !s.isWon && !s.isLost)?.id ?? stages[0]?.id ?? "",
      value: initial ? String(initial.value) : "",
      expectedCloseAt: dateOnly(initial?.expectedCloseAt ?? null),
      ownerId: initial?.ownerId ?? "",
      customData: toFormValues(fields, initial?.customData ?? {}),
    },
  });
  const { register, formState, control, getValues, setValue } = form;
  const err = (k: keyof FormValues) => formState.errors[k]?.message as string | undefined;

  const onSubmit = form.handleSubmit((values) => {
    setFormError(null);
    startTransition(async () => {
      const input = toInput(values);
      const res = initial ? await updateDealAction(workspace.slug, initial.id, input) : await createDealAction(workspace.slug, input);
      if (res.ok) return onSaved(res.data.id);
      setFormError(res.error);
      for (const [path, msgs] of Object.entries(res.fieldErrors ?? {})) form.setError(path as keyof FormValues, { message: msgs[0] });
    });
  });

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className="grid gap-6 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormField id="entityId" label={`${t("entity.singular")} *`} error={err("entityId")}>
              <Controller
                control={control}
                name="entityId"
                render={({ field }) => (
                  <EntityPicker
                    id="entityId"
                    value={field.value}
                    label={entityLabel}
                    invalid={!!err("entityId")}
                    onChange={(id, name) => {
                      field.onChange(id);
                      setEntityLabel(name);
                      if (id && !getValues("title")) setValue("title", name, { shouldValidate: true });
                    }}
                  />
                )}
              />
            </FormField>
          </div>
          <div className="sm:col-span-2">
            <FormField id="title" label="Title *" error={err("title")}>
              <Input id="title" aria-invalid={!!err("title")} {...register("title")} />
            </FormField>
          </div>
          <FormField id="stageId" label="Stage" error={err("stageId")}>
            <NativeSelect id="stageId" {...register("stageId")}>
              {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="value" label={`Value (${workspace.currency})`} error={err("value")}>
            <Input id="value" type="number" inputMode="decimal" min={0} step="any" aria-invalid={!!err("value")} {...register("value")} />
          </FormField>
          <FormField id="expectedCloseAt" label="Expected close" error={err("expectedCloseAt")}>
            <Input id="expectedCloseAt" type="date" {...register("expectedCloseAt")} />
          </FormField>
          <FormField id="ownerId" label="Owner" hint={canReassign ? undefined : "Only managers can reassign."}>
            <NativeSelect id="ownerId" disabled={!canReassign} {...register("ownerId")}>
              {!initial && <option value="">Me</option>}
              {config.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
        </div>

        {fields.length > 0 && (
          <div className="border-t pt-5">
            <h3 className="mb-4 text-sm font-semibold">{t("deal.singular")} details</h3>
            <DynamicFieldRenderer fields={fields} currency={workspace.currency} />
          </div>
        )}

        {formError && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{formError}</p>
        )}
        <div className="sticky bottom-0 -mx-5 -mb-5 flex justify-end gap-2 border-t bg-background px-5 py-3">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>Cancel</Button>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            {initial ? "Save changes" : t.action("add", "deal")}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
}
