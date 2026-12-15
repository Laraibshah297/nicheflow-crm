"use client";

import { Controller, useFormContext, type FieldError } from "react-hook-form";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { WorkspaceField } from "@/server/services/workspace.service";

/**
 * Renders a tenant's custom field definitions as form controls (docs/02 §3.3).
 * Must be inside a react-hook-form <FormProvider>; values live under `${name}.${field.key}`.
 * Validation comes from buildCustomDataSchema(defs) — the same schema the server enforces.
 */
export function DynamicFieldRenderer({
  fields,
  name = "customData",
  currency,
}: {
  fields: WorkspaceField[];
  name?: string;
  currency: string;
}) {
  const { register, control, formState } = useFormContext();
  const errs = (formState.errors[name] ?? {}) as Record<string, FieldError | undefined>;

  const sections = new Map<string, WorkspaceField[]>();
  for (const f of fields) {
    const s = f.section ?? "Details";
    sections.set(s, [...(sections.get(s) ?? []), f]);
  }

  return (
    <div className="grid gap-6">
      {[...sections].map(([section, list]) => (
        <fieldset key={section} className="grid gap-4">
          {sections.size > 1 && <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{section}</legend>}
          <div className="grid gap-4 sm:grid-cols-2">
            {list.map((f) => {
              const id = `cf-${f.key}`;
              const path = `${name}.${f.key}`;
              const error = errs[f.key]?.message;
              const a11y = { id, "aria-invalid": Boolean(error), "aria-describedby": error ? `${id}-error` : f.helpText ? `${id}-hint` : undefined };
              const label = f.required ? `${f.label} *` : f.label;
              const wide = f.type === "textarea" || f.type === "multiselect";

              let input: React.ReactNode;
              switch (f.type) {
                case "textarea":
                  input = <Textarea {...a11y} placeholder={f.placeholder ?? undefined} {...register(path)} />;
                  break;
                case "number":
                case "currency":
                  input = (
                    <div className="relative">
                      {f.type === "currency" && (
                        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs text-muted-foreground">{currency}</span>
                      )}
                      <Input
                        {...a11y}
                        type="number"
                        inputMode="decimal"
                        step={f.type === "currency" ? "0.01" : "any"}
                        min={f.validation?.min}
                        max={f.validation?.max}
                        className={cn(f.type === "currency" && "pl-12")}
                        {...register(path)}
                      />
                    </div>
                  );
                  break;
                case "date":
                  input = <Input {...a11y} type="date" {...register(path)} />;
                  break;
                case "datetime":
                  input = <Input {...a11y} type="datetime-local" {...register(path)} />;
                  break;
                case "boolean":
                  input = (
                    <Controller
                      control={control}
                      name={path}
                      render={({ field }) => (
                        <label className="flex h-9 items-center gap-2 text-sm">
                          <input
                            id={id}
                            type="checkbox"
                            className="size-4 accent-[var(--primary)]"
                            checked={Boolean(field.value)}
                            onChange={(e) => field.onChange(e.target.checked)}
                            onBlur={field.onBlur}
                          />
                          {f.label}
                        </label>
                      )}
                    />
                  );
                  break;
                case "select":
                  input = (
                    <NativeSelect {...a11y} {...register(path)}>
                      <option value="">—</option>
                      {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </NativeSelect>
                  );
                  break;
                case "multiselect":
                  input = (
                    <Controller
                      control={control}
                      name={path}
                      render={({ field }) => {
                        const value: string[] = Array.isArray(field.value) ? field.value : [];
                        return (
                          <div id={id} role="group" aria-label={f.label} className="flex flex-wrap gap-2">
                            {f.options.map((o) => {
                              const on = value.includes(o);
                              return (
                                <button
                                  key={o}
                                  type="button"
                                  aria-pressed={on}
                                  onClick={() => field.onChange(on ? value.filter((v) => v !== o) : [...value, o])}
                                  className={cn(
                                    "rounded-full border px-3 py-1 text-xs transition-colors",
                                    on ? "border-primary bg-accent text-accent-foreground" : "text-muted-foreground hover:border-foreground/30",
                                  )}
                                >
                                  {o}
                                </button>
                              );
                            })}
                          </div>
                        );
                      }}
                    />
                  );
                  break;
                default: {
                  const type = f.type === "email" ? "email" : f.type === "phone" ? "tel" : f.type === "url" ? "url" : "text";
                  input = <Input {...a11y} type={type} placeholder={f.placeholder ?? undefined} {...register(path)} />;
                }
              }

              return (
                <div key={f.id} className={cn(wide && "sm:col-span-2")}>
                  {f.type === "boolean" ? (
                    <div className="grid gap-2">
                      <span className="text-sm font-medium">{label}</span>
                      {input}
                      {error && <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{error}</p>}
                    </div>
                  ) : (
                    <FormField id={id} label={label} error={error} hint={f.helpText ?? undefined}>
                      {input}
                    </FormField>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
