"use client";

import { toNestErrors } from "@hookform/resolvers";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Controller, FormProvider, useForm, useWatch, type FieldErrors, type Resolver } from "react-hook-form";
import { EntityPicker } from "@/components/crm/entity-picker";
import { DynamicFieldRenderer } from "@/components/crm/dynamic-field-renderer";
import { fromFormValues, toFormValues } from "@/components/crm/field-values";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { BOOKING_STATUS_LABEL, BOOKING_STATUSES, buildBookingFormSchema, type BookingInput, type BookingStatus } from "@/lib/validation/bookings";
import { createBookingAction, updateBookingAction } from "@/server/actions/booking.actions";
import { entityDealsAction } from "@/server/actions/deal.actions";
import type { BookingView } from "@/server/services/booking.service";

type FormValues = {
  entityId: string;
  dealId: string;
  title: string;
  date: string;
  startTime: string;
  durationMinutes: string;
  resource: string;
  assigneeId: string;
  status: BookingStatus;
  notes: string;
  customData: Record<string, unknown>;
};

export type BookingPrefill = { entityId?: string; entityName?: string; date?: string; time?: string; resource?: string };

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];

export function BookingForm({
  initial,
  prefill,
  onSaved,
  onCancel,
}: {
  initial?: BookingView;
  prefill?: BookingPrefill;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const { t, workspace, config, fieldsFor } = useNiche();
  const fields = fieldsFor("BOOKING");
  const schema = useMemo(() => buildBookingFormSchema(fields), [fields]);
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [entityName, setEntityName] = useState(initial?.entity.name ?? prefill?.entityName ?? "");
  const [deals, setDeals] = useState<{ id: string; title: string; status: string }[]>(initial?.deal ? [{ ...initial.deal, status: "OPEN" }] : []);
  const resources = config.bookingResources;

  const toInput = (v: FormValues): BookingInput => ({
    entityId: v.entityId,
    dealId: v.dealId,
    title: v.title,
    date: v.date,
    startTime: v.startTime,
    durationMinutes: Number(v.durationMinutes),
    resource: v.resource,
    assigneeId: v.assigneeId,
    status: v.status,
    notes: v.notes,
    customData: fromFormValues(fields, v.customData),
  });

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
      entityId: initial?.entity.id ?? prefill?.entityId ?? "",
      dealId: initial?.deal?.id ?? "",
      title: initial?.title ?? "",
      date: initial?.date ?? prefill?.date ?? "",
      startTime: initial?.startTime ?? prefill?.time ?? "09:00",
      durationMinutes: String(initial?.durationMinutes ?? 30),
      resource: initial?.resource ?? prefill?.resource ?? "",
      assigneeId: initial?.assignee?.id ?? "",
      status: initial?.status ?? "SCHEDULED",
      notes: initial?.notes ?? "",
      customData: toFormValues(fields, initial?.customData ?? {}),
    },
  });
  const { register, formState, control } = form;
  const err = (k: keyof FormValues) => formState.errors[k]?.message as string | undefined;
  const entityId = useWatch({ control, name: "entityId" });
  const duration = useWatch({ control, name: "durationMinutes" });

  useEffect(() => {
    if (!entityId) return setDeals([]);
    let live = true;
    entityDealsAction(workspace.slug, entityId).then((r) => live && r.ok && setDeals(r.data));
    return () => {
      live = false;
    };
  }, [entityId, workspace.slug]);

  const onSubmit = form.handleSubmit((values) => {
    setFormError(null);
    startTransition(async () => {
      const input = toInput(values);
      const res = initial ? await updateBookingAction(workspace.slug, initial.id, input) : await createBookingAction(workspace.slug, input);
      if (res.ok) return onSaved(res.data.id);
      setFormError(res.error);
      for (const [path, msgs] of Object.entries(res.fieldErrors ?? {})) form.setError(path as keyof FormValues, { message: msgs[0] });
    });
  });

  const durationOptions = DURATIONS.includes(Number(duration)) ? DURATIONS : [...DURATIONS, Number(duration)].filter(Boolean).sort((a, b) => a - b);

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className="grid gap-6 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormField id="bk-entity" label={`${t("entity.singular")} *`} error={err("entityId")}>
              <Controller
                control={control}
                name="entityId"
                render={({ field }) => (
                  <EntityPicker
                    id="bk-entity"
                    value={field.value}
                    label={entityName}
                    invalid={!!err("entityId")}
                    onChange={(id, name) => {
                      field.onChange(id);
                      setEntityName(name);
                      form.setValue("dealId", "");
                    }}
                  />
                )}
              />
            </FormField>
          </div>
          <div className="sm:col-span-2">
            <FormField id="bk-title" label="Title *" error={err("title")}>
              <Input id="bk-title" placeholder="e.g. Check-up, Oil change" aria-invalid={!!err("title")} {...register("title")} />
            </FormField>
          </div>
          <FormField id="bk-date" label="Date *" error={err("date")}>
            <Input id="bk-date" type="date" aria-invalid={!!err("date")} {...register("date")} />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="bk-time" label="Start *" error={err("startTime")}>
              <Input id="bk-time" type="time" step={300} aria-invalid={!!err("startTime")} {...register("startTime")} />
            </FormField>
            <FormField id="bk-duration" label="Duration" error={err("durationMinutes")}>
              <NativeSelect id="bk-duration" {...register("durationMinutes")}>
                {durationOptions.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`.replace(".5 h", "½ h")}</option>)}
              </NativeSelect>
            </FormField>
          </div>
          <FormField id="bk-resource" label="Resource" error={err("resource")} hint={resources.length ? undefined : "Add chairs, bays or rooms in Settings → General."}>
            {resources.length ? (
              <NativeSelect id="bk-resource" {...register("resource")}>
                <option value="">None</option>
                {[...new Set([...resources, ...(initial?.resource ? [initial.resource] : [])])].map((r) => <option key={r}>{r}</option>)}
              </NativeSelect>
            ) : (
              <Input id="bk-resource" {...register("resource")} />
            )}
          </FormField>
          <FormField id="bk-assignee" label="Assigned to">
            <NativeSelect id="bk-assignee" {...register("assigneeId")}>
              {!initial && <option value="">Me</option>}
              {initial && <option value="">Nobody</option>}
              {config.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="bk-deal" label={`${t("deal.singular")} (optional)`} error={err("dealId")}>
            <NativeSelect id="bk-deal" disabled={!entityId} {...register("dealId")}>
              <option value="">None</option>
              {deals.map((d) => <option key={d.id} value={d.id}>{d.title}{d.status !== "OPEN" ? ` (${d.status.toLowerCase()})` : ""}</option>)}
            </NativeSelect>
          </FormField>
          {initial && (
            <FormField id="bk-status" label="Status">
              <NativeSelect id="bk-status" {...register("status")}>
                {BOOKING_STATUSES.map((s) => <option key={s} value={s}>{BOOKING_STATUS_LABEL[s]}</option>)}
              </NativeSelect>
            </FormField>
          )}
          <div className="sm:col-span-2">
            <FormField id="bk-notes" label="Notes" error={err("notes")}>
              <Textarea id="bk-notes" rows={3} {...register("notes")} />
            </FormField>
          </div>
        </div>

        {fields.length > 0 && (
          <div className="border-t pt-5">
            <h3 className="mb-4 text-sm font-semibold">{t("booking.singular")} details</h3>
            <DynamicFieldRenderer fields={fields} currency={workspace.currency} />
          </div>
        )}

        {formError && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{formError}</p>}
        <div className="sticky bottom-0 -mx-5 -mb-5 flex justify-end gap-2 border-t bg-background px-5 py-3">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>Cancel</Button>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            {initial ? "Save changes" : t.action("new", "booking")}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
}
