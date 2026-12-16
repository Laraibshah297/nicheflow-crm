"use client";

import { ArrowLeft, ArrowRight, Check, Loader2, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useForm, useWatch, type FieldErrors, type Resolver } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { buildBlueprint, draftFromBlueprint } from "@/lib/custom-builder";
import { cn, slugify } from "@/lib/utils";
import { ONBOARDING_INVITE_ROLES, onboardingInvitesSchema } from "@/lib/validation/settings";
import { COUNTRIES, CURRENCIES, createWorkspaceSchema, type CreateWorkspaceInput } from "@/lib/validation/workspace";
import { createWorkspaceAction } from "@/server/actions/workspace.actions";
import type { FieldType, NicheBlueprint, NicheKey } from "@/types/blueprint";
import { CustomNicheBuilder, type BuilderState } from "./custom-niche-builder";

export type NicheOption = {
  key: NicheKey;
  name: string;
  tagline: string;
  description: string;
  icon: React.ReactNode;
  defaultCurrency: string;
  terms: { entity: string; deal: string; booking: string };
  pipelines: string[];
  stages: Array<{ name: string; color: string; outcome: "won" | "lost" | null }>;
  fields: Array<{ label: string; type: FieldType }>;
  fieldCount: number;
  kpis: string[];
  demoCount: number;
};

type FormValues = {
  name: string;
  slug: string;
  nicheKey: NicheKey | "";
  currency: string;
  timezone: string;
  country: string;
  demoData: boolean;
};

const STEPS = ["Workspace", "Industry", "Preview", "Team"] as const;
const STEP_FIELDS: Array<Array<keyof FormValues>> = [["name", "slug", "currency", "timezone", "country"], ["nicheKey"], [], []];

type InviteRow = { email: string; role: (typeof ONBOARDING_INVITE_ROLES)[number] };
const ROLE_HINT: Record<InviteRow["role"], string> = {
  ADMIN: "Everything except billing and ownership",
  MANAGER: "Records, pipelines and reports",
  STAFF: "Day-to-day records and tasks",
};

function browserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Validate with the SAME schema the server uses; blank optional strings become undefined first. */
const workspaceResolver: Resolver<FormValues> = (values) => {
  const r = createWorkspaceSchema.safeParse({
    ...values,
    slug: values.slug || undefined,
    country: values.country || undefined,
    nicheKey: values.nicheKey || undefined,
  });
  if (r.success) return { values, errors: {} };
  const errors: FieldErrors<FormValues> = {};
  for (const issue of r.error.issues) {
    const key = issue.path[0] as keyof FormValues;
    errors[key] ??= { type: issue.code, message: issue.message };
  }
  return { values: {}, errors };
};

export function OnboardingWizard({ niches, customTemplate }: { niches: NicheOption[]; customTemplate: NicheBlueprint }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteRow[]>([{ email: "", role: "STAFF" }]);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const filledInvites = invites.filter((r) => r.email.trim() !== "");
  const [custom, setCustom] = useState<BuilderState>(() => ({ base: customTemplate, draft: draftFromBlueprint(customTemplate) }));
  const [customError, setCustomError] = useState<string | null>(null);
  const slugTouched = useRef(false);
  const currencyTouched = useRef(false);

  const form = useForm<FormValues>({
    defaultValues: { name: "", slug: "", nicheKey: "", currency: "USD", timezone: "UTC", country: "", demoData: true },
    mode: "onTouched",
    resolver: workspaceResolver,
  });
  const { register, setValue, trigger, formState, control } = form;
  const [name, nicheKey, demoData] = useWatch({ control, name: ["name", "nicheKey", "demoData"] });
  const niche = useMemo(() => niches.find((n) => n.key === nicheKey), [niches, nicheKey]);
  const isCustom = nicheKey === "custom";
  const customBuild = useMemo(() => (isCustom ? buildBlueprint(custom.draft, custom.base) : null), [isCustom, custom]);
  const timezone = useWatch({ control, name: "timezone" });
  const timezones = useMemo(() => {
    let list: string[] = [];
    try {
      list = Intl.supportedValuesOf("timeZone");
    } catch {}
    // Some engines omit "UTC" (or the browser's own alias) from the list; keep the current value selectable.
    return Array.from(new Set(["UTC", timezone, ...list].filter(Boolean)));
  }, [timezone]);

  // Browser timezone, set after mount to avoid a hydration mismatch.
  useEffect(() => setValue("timezone", browserTimezone()), [setValue]);
  // Auto-slug from the name until the user edits the slug themselves.
  useEffect(() => {
    if (!slugTouched.current) setValue("slug", slugify(name ?? ""));
  }, [name, setValue]);
  // Niche default currency unless the user picked one.
  useEffect(() => {
    if (niche && !currencyTouched.current) setValue("currency", niche.defaultCurrency);
  }, [niche, setValue]);

  async function next() {
    if (!(await trigger(STEP_FIELDS[step]))) return;
    if (step === 2 && customBuild && customBuild.errors.length) {
      setCustomError("Fix the problems listed above to continue.");
      return;
    }
    setCustomError(null);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  function updateInvite(i: number, patch: Partial<InviteRow>) {
    setInvites((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    setInviteError(null);
  }

  function submit(skipInvites = false) {
    setFormError(null);
    const parsed = onboardingInvitesSchema.safeParse(skipInvites ? [] : filledInvites);
    if (!parsed.success) {
      setInviteError(parsed.error.issues[0]?.message ?? "Check the invite list.");
      return;
    }
    const v = form.getValues();
    const payload: CreateWorkspaceInput = {
      name: v.name,
      slug: v.slug || undefined,
      nicheKey: v.nicheKey as NicheKey,
      currency: v.currency,
      timezone: v.timezone,
      country: v.country || undefined,
      demoData: v.demoData,
      ...(customBuild ? { customBlueprint: customBuild.blueprint } : {}),
    };
    startTransition(async () => {
      const res = await createWorkspaceAction(payload, parsed.data);
      if (res.ok) {
        // With invites, land on Members where the invite links can be copied.
        router.push(res.data.invited > 0 || res.data.inviteErrors.length > 0 ? `/w/${res.data.slug}/settings/members` : `/w/${res.data.slug}`);
        router.refresh();
        return;
      }
      setFormError(res.error);
      if (res.fieldErrors?.slug) {
        form.setError("slug", { message: "This URL is taken — try another." });
        setStep(0);
      }
    });
  }

  const err = (k: keyof FormValues) => formState.errors[k]?.message as string | undefined;

  return (
    <div className="grid gap-8">
      {/* Stepper */}
      <ol className="flex items-center gap-3 text-sm" aria-label="Setup progress">
        {STEPS.map((label, i) => (
          <li key={label} className="flex items-center gap-3" aria-current={i === step ? "step" : undefined}>
            <span
              className={cn(
                "grid size-7 place-items-center rounded-full border text-xs font-semibold",
                i < step && "border-primary bg-primary text-primary-foreground",
                i === step && "border-primary text-primary",
                i > step && "text-muted-foreground",
              )}
            >
              {i < step ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className={cn(i === step ? "font-medium" : "text-muted-foreground")}>{i === 2 && isCustom ? "Build" : label}</span>
            {i < STEPS.length - 1 && <span aria-hidden className="h-px w-8 bg-border sm:w-16" />}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <section className="grid max-w-xl gap-5">
          <div>
            <h1 className="text-3xl font-semibold">Name your workspace</h1>
            <p className="mt-1 text-muted-foreground">Usually your business name. You can change it later.</p>
          </div>
          <FormField id="name" label="Workspace name" error={err("name")}>
            <Input id="name" autoFocus placeholder="Smile Dental Clinic" aria-invalid={!!err("name")} {...register("name")} />
          </FormField>
          <FormField id="slug" label="Workspace URL" error={err("slug")} hint="Lowercase letters, numbers and dashes.">
            <div className="flex items-center rounded-md border border-input focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30">
              <span className="pl-3 text-sm text-muted-foreground">/w/</span>
              <input
                id="slug"
                className="h-9 flex-1 bg-transparent pr-3 text-sm outline-none"
                aria-invalid={!!err("slug")}
                {...register("slug", { onChange: () => (slugTouched.current = true) })}
              />
            </div>
          </FormField>
          <div className="grid gap-5 sm:grid-cols-3">
            <FormField id="currency" label="Currency">
              <NativeSelect id="currency" {...register("currency", { onChange: () => (currencyTouched.current = true) })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </NativeSelect>
            </FormField>
            <FormField id="country" label="Country">
              <NativeSelect id="country" {...register("country")}>
                <option value="">Other / skip</option>
                {COUNTRIES.map(([code, n]) => <option key={code} value={code}>{n}</option>)}
              </NativeSelect>
            </FormField>
            <FormField id="timezone" label="Timezone">
              <NativeSelect id="timezone" {...register("timezone")}>
                {timezones.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
              </NativeSelect>
            </FormField>
          </div>
        </section>
      )}

      {step === 1 && (
        <section className="grid gap-5">
          <div>
            <h1 className="text-3xl font-semibold">What kind of business is it?</h1>
            <p className="mt-1 text-muted-foreground">We&apos;ll set up the language, pipeline, fields and dashboard for your industry.</p>
          </div>
          <fieldset>
            <legend className="sr-only">Industry</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {niches.map((n) => {
                const selected = n.key === nicheKey;
                return (
                  <label
                    key={n.key}
                    className={cn(
                      "relative flex cursor-pointer flex-col gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary/60",
                      "has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
                      selected && "border-primary ring-1 ring-primary",
                    )}
                  >
                    <input type="radio" value={n.key} className="sr-only" {...register("nicheKey")} />
                    <div className="flex items-start justify-between">
                      <span className="grid size-9 place-items-center rounded-lg bg-accent text-accent-foreground">{n.icon}</span>
                      {selected && <Check className="size-5 text-primary" aria-hidden />}
                    </div>
                    <div>
                      <p className="font-display font-semibold">{n.name}</p>
                      <p className="text-xs text-muted-foreground">{n.tagline}</p>
                    </div>
                    <p className="text-sm text-muted-foreground">{n.description}</p>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {err("nicheKey") && <p role="alert" className="text-sm text-destructive">{err("nicheKey")}</p>}
        </section>
      )}

      {step === 2 && niche && isCustom && customBuild && (
        <section className="grid gap-5">
          <div>
            <h1 className="text-3xl font-semibold">Build your niche</h1>
            <p className="mt-1 text-muted-foreground">Start blank, from an industry, or from a JSON file. Everything stays editable later in Settings.</p>
          </div>
          <CustomNicheBuilder value={custom} onChange={(v) => { setCustom(v); setCustomError(null); }} niches={niches.map((n) => ({ key: n.key, name: n.name }))} />
          {customBuild.blueprint.demo.entities.length > 0 && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4">
              <input type="checkbox" className="mt-1 size-4 accent-[var(--primary)]" {...register("demoData")} />
              <span>
                <span className="block font-medium">Load sample {custom.draft.terminology.entity.plural.toLowerCase()}</span>
                <span className="text-sm text-muted-foreground">{customBuild.blueprint.demo.entities.length} example records so you can explore right away.</span>
              </span>
            </label>
          )}
          {customError && <p role="alert" className="text-sm text-destructive">{customError}</p>}
        </section>
      )}

      {step === 2 && niche && !isCustom && (
        <section className="grid gap-5">
          <div>
            <h1 className="text-3xl font-semibold">Here&apos;s your {niche.name} workspace</h1>
            <p className="mt-1 text-muted-foreground">Everything below is editable later in Settings.</p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-base">Your vocabulary</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {Object.values(niche.terms).map((t) => <Badge key={t} variant="lime">{t}</Badge>)}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-base">Dashboard KPIs</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {niche.kpis.map((k) => <Badge key={k} variant="secondary">{k}</Badge>)}
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base">{niche.pipelines[0]}</CardTitle>
                {niche.pipelines.length > 1 && (
                  <p className="text-xs text-muted-foreground">+ {niche.pipelines.slice(1).join(", ")}</p>
                )}
              </CardHeader>
              <CardContent>
                <ol className="flex flex-wrap gap-2">
                  {niche.stages.map((s) => (
                    <li key={s.name} className="flex items-center gap-2 rounded-md border px-2.5 py-1 text-sm">
                      <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: s.color }} />
                      {s.name}
                      {s.outcome && <span className="sr-only">({s.outcome})</span>}
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle className="text-base">{niche.fieldCount} custom fields</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {niche.fields.map((f) => (
                  <Badge key={f.label} variant="outline">
                    {f.label} <span className="text-muted-foreground">· {f.type}</span>
                  </Badge>
                ))}
                {niche.fieldCount > niche.fields.length && (
                  <Badge variant="outline">+{niche.fieldCount - niche.fields.length} more</Badge>
                )}
              </CardContent>
            </Card>
          </div>
          {niche.demoCount > 0 && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4">
              <input type="checkbox" className="mt-1 size-4 accent-[var(--primary)]" {...register("demoData")} />
              <span>
                <span className="block font-medium">Load sample {niche.terms.entity.toLowerCase()}</span>
                <span className="text-sm text-muted-foreground">
                  {niche.demoCount} example records with {niche.terms.deal.toLowerCase()} and {niche.terms.booking.toLowerCase()} so you can explore right away.
                </span>
              </span>
            </label>
          )}
        </section>
      )}

      {step === 3 && niche && (
        <section className="grid gap-5">
          <div>
            <h1 className="text-3xl font-semibold">Invite your team</h1>
            <p className="mt-1 text-muted-foreground">
              Optional. Each person gets a private invite link (valid 7 days) that you can copy from Settings → Members.
            </p>
          </div>
          <ul className="grid gap-3">
            {invites.map((row, i) => (
              <li key={i} className="grid gap-2 sm:grid-cols-[1fr_12rem_auto] sm:items-end" data-invite-row={i}>
                <FormField label={`Email ${i + 1}`} id={`invite-email-${i}`}>
                  <Input
                    id={`invite-email-${i}`}
                    type="email"
                    autoComplete="off"
                    placeholder="teammate@company.com"
                    value={row.email}
                    onChange={(e) => updateInvite(i, { email: e.target.value })}
                  />
                </FormField>
                <FormField label={`Role ${i + 1}`} id={`invite-role-${i}`}>
                  <NativeSelect
                    id={`invite-role-${i}`}
                    value={row.role}
                    onChange={(e) => updateInvite(i, { role: e.target.value as InviteRow["role"] })}
                  >
                    {ONBOARDING_INVITE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r.charAt(0) + r.slice(1).toLowerCase()}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove invite ${i + 1}`}
                  disabled={invites.length === 1}
                  onClick={() => setInvites((rows) => rows.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
                <p className="text-xs text-muted-foreground sm:col-span-3">{ROLE_HINT[row.role]}</p>
              </li>
            ))}
          </ul>
          <div>
            <Button
              variant="outline"
              size="sm"
              disabled={invites.length >= 10}
              onClick={() => setInvites((rows) => [...rows, { email: "", role: "STAFF" }])}
            >
              <Plus /> Add another
            </Button>
          </div>
          {inviteError && <p role="alert" className="text-sm text-destructive">{inviteError}</p>}
        </section>
      )}

      {formError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}

      <div className="flex items-center justify-between border-t pt-6">
        <Button variant="ghost" onClick={() => setStep((s) => Math.max(s - 1, 0))} disabled={step === 0 || pending}>
          <ArrowLeft /> Back
        </Button>
        {step < STEPS.length - 1 ? (
          <Button onClick={next}>
            Continue <ArrowRight />
          </Button>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {filledInvites.length > 0 && (
              <Button variant="ghost" onClick={() => submit(true)} disabled={pending}>
                Skip invites
              </Button>
            )}
            <Button onClick={() => submit()} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <Check />}
              {pending
                ? "Setting up…"
                : filledInvites.length > 0
                  ? `Create workspace & invite ${filledInvites.length}`
                  : demoData
                    ? "Create workspace with sample data"
                    : "Create workspace"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
