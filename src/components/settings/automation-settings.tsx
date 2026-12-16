"use client";

import { Pencil, Plus, Zap } from "lucide-react";
import { useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet } from "@/components/ui/sheet";
import type { Translator } from "@/lib/terminology";
import type { AutomationActionData, AutomationInput, AutomationTriggerData } from "@/lib/validation/settings";
import { EVENT_DESCRIPTIONS } from "@/lib/webhook-events";
import { deleteAutomationAction, setAutomationEnabledAction, upsertAutomationAction } from "@/server/actions/automation.actions";
import type { AutomationRowView } from "@/server/services/automation.service";
import type { SettingsField, SettingsPipeline } from "@/server/services/settings.service";
import { DOMAIN_EVENTS, type CustomConditionOp, type DomainEvent } from "@/types/blueprint";
import { ConfirmButton, SettingsSection, StatusLine, Switch, fieldError, useRunner } from "./kit";

type Ctx = { pipelines: SettingsPipeline[]; fields: SettingsField[]; t: Translator };

const OPS: Array<[CustomConditionOp, string]> = [
  ["eq", "is"],
  ["neq", "is not"],
  ["gte", "≥"],
  ["lte", "≤"],
  ["exists", "is set"],
  ["due_within_days", "is due within (days)"],
  ["overdue", "is overdue"],
];
const NO_VALUE: CustomConditionOp[] = ["exists", "overdue", "not_overdue"];
const DEAL_EVENTS: DomainEvent[] = ["deal.created", "stage.changed", "deal.won", "deal.lost"];

function eventLabel(e: string, t: Translator) {
  const map: Partial<Record<DomainEvent, string>> = {
    "entity.created": `a ${t("entity.singular", { case: "lower" })} is created`,
    "entity.updated": `a ${t("entity.singular", { case: "lower" })} is updated`,
    "lead.created": "a new lead arrives",
    "deal.created": `a ${t("deal.singular", { case: "lower" })} is created`,
    "stage.changed": `a ${t("deal.singular", { case: "lower" })} moves`,
    "deal.won": `a ${t("deal.singular", { case: "lower" })} is won`,
    "deal.lost": `a ${t("deal.singular", { case: "lower" })} is lost`,
    "appointment.scheduled": `a ${t("booking.singular", { case: "lower" })} is scheduled`,
    "appointment.updated": `a ${t("booking.singular", { case: "lower" })} changes`,
    "appointment.cancelled": `a ${t("booking.singular", { case: "lower" })} is cancelled`,
    "task.due": "a task is about to be due",
    "invoice.paid": `an ${t("invoice.singular", { case: "lower" })} is paid`,
  };
  return map[e as DomainEvent] ?? e;
}

export function describeTrigger(tr: AutomationTriggerData, { pipelines, fields, t }: Ctx) {
  if (tr.type === "date_field_due") {
    const f = fields.find((x) => x.target === tr.target && x.key === tr.fieldKey);
    const label = f?.label ?? tr.fieldKey;
    const who = tr.target === "DEAL" ? t("deal.singular") : t("entity.singular");
    if (tr.offsetDays === 0) return `On a ${who}'s ${label}`;
    return `${Math.abs(tr.offsetDays)} day${Math.abs(tr.offsetDays) === 1 ? "" : "s"} ${tr.offsetDays < 0 ? "before" : "after"} a ${who}'s ${label}`;
  }
  const p = pipelines.find((x) => x.key === tr.pipelineKey);
  const stage = (p ?? pipelines.find((x) => x.stages.some((s) => s.key === tr.stageKey)))?.stages.find((s) => s.key === tr.stageKey);
  let s = `When ${eventLabel(tr.event, t)}`;
  if (tr.stageKey) s += ` into “${stage?.name ?? tr.stageKey}”`;
  if (p) s += ` (${p.name})`;
  for (const c of tr.where ?? []) {
    const f = fields.find((x) => x.key === c.key);
    const op = OPS.find(([o]) => o === c.op)?.[1] ?? c.op;
    s += ` and ${f?.label ?? c.key} ${op}${NO_VALUE.includes(c.op) ? "" : ` ${Array.isArray(c.value) ? c.value.join(", ") : String(c.value)}`}`;
  }
  return s;
}

export function describeAction(a: AutomationActionData) {
  return a.type === "emit_webhook" ? `send the “${a.event}” webhook` : `create task “${a.title}”${a.dueInDays ? ` due in ${a.dueInDays} day${a.dueInDays === 1 ? "" : "s"}` : " due today"}`;
}

type Draft = {
  id?: string;
  name: string;
  enabled: boolean;
  triggerType: "event" | "date_field_due";
  event: DomainEvent;
  pipelineKey: string;
  stageKey: string;
  condKey: string;
  condOp: CustomConditionOp;
  condValue: string;
  extraWhere: NonNullable<Extract<AutomationTriggerData, { type: "event" }>["where"]>;
  target: "ENTITY" | "DEAL";
  fieldKey: string;
  days: number;
  direction: "before" | "after";
  actionType: "emit_webhook" | "create_task";
  webhookEvent: string;
  taskTitle: string;
  dueInDays: number;
  priority: "LOW" | "MEDIUM" | "HIGH";
};

function toDraft(a?: AutomationRowView): Draft {
  const tr = a?.trigger;
  const ac = a?.action;
  const ev = tr?.type === "event" ? tr : null;
  const dt = tr?.type === "date_field_due" ? tr : null;
  const first = ev?.where?.[0];
  return {
    id: a?.id,
    name: a?.name ?? "",
    enabled: a?.enabled ?? true,
    triggerType: tr?.type ?? "event",
    event: ev?.event ?? "stage.changed",
    pipelineKey: ev?.pipelineKey ?? "",
    stageKey: ev?.stageKey ?? "",
    condKey: first?.key ?? "",
    condOp: first?.op ?? "eq",
    condValue: first?.value === undefined ? "" : Array.isArray(first.value) ? first.value.join(", ") : String(first.value),
    extraWhere: ev?.where?.slice(1) ?? [],
    target: dt?.target ?? "ENTITY",
    fieldKey: dt?.fieldKey ?? "",
    days: Math.abs(dt?.offsetDays ?? 7),
    direction: (dt?.offsetDays ?? -1) > 0 ? "after" : "before",
    actionType: ac?.type ?? "create_task",
    webhookEvent: ac?.type === "emit_webhook" ? ac.event : "",
    taskTitle: ac?.type === "create_task" ? ac.title : "",
    dueInDays: ac?.type === "create_task" ? ac.dueInDays : 1,
    priority: ac?.type === "create_task" ? ac.priority : "MEDIUM",
  };
}

function toInput(d: Draft, fields: SettingsField[]): AutomationInput {
  const condField = fields.find((f) => f.key === d.condKey);
  const parseValue = (): string | number | boolean | undefined => {
    if (NO_VALUE.includes(d.condOp)) return undefined;
    if (d.condOp === "due_within_days" || condField?.type === "number" || condField?.type === "currency") return Number(d.condValue);
    if (condField?.type === "boolean") return d.condValue === "true";
    return d.condValue;
  };
  const where = [...(d.condKey ? [{ key: d.condKey, op: d.condOp, value: parseValue() }] : []), ...d.extraWhere];
  return {
    id: d.id,
    name: d.name,
    enabled: d.enabled,
    trigger:
      d.triggerType === "event"
        ? { type: "event", event: d.event, pipelineKey: d.pipelineKey || undefined, stageKey: d.stageKey || undefined, where: where.length ? where : undefined }
        : { type: "date_field_due", target: d.target, fieldKey: d.fieldKey, offsetDays: d.direction === "before" ? -d.days : d.days },
    action: d.actionType === "emit_webhook" ? { type: "emit_webhook", event: d.webhookEvent } : { type: "create_task", title: d.taskTitle, dueInDays: d.dueInDays, priority: d.priority },
  };
}

function AutomationForm({ slug, draft: initial, ctx, onDone }: { slug: string; draft: Draft; ctx: Ctx; onDone: () => void }) {
  const [d, setD] = useState(initial);
  const { run, pending, status } = useRunner();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const { pipelines, fields, t } = ctx;
  const dealEvent = DEAL_EVENTS.includes(d.event);
  const stages = (pipelines.find((p) => p.key === d.pipelineKey) ?? (d.pipelineKey ? undefined : pipelines.find((p) => p.isDefault)))?.stages ?? [];
  const condTarget = dealEvent ? "DEAL" : "ENTITY";
  const condFields = fields.filter((f) => f.target === condTarget && !f.archived);
  const dateFields = fields.filter((f) => f.target === d.target && !f.archived && (f.type === "date" || f.type === "datetime"));
  const preview = (() => {
    try {
      const i = toInput(d, fields);
      return `${describeTrigger(i.trigger as AutomationTriggerData, ctx)} → ${describeAction(i.action as AutomationActionData)}`;
    } catch {
      return "";
    }
  })();

  return (
    <form
      className="grid gap-5 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => upsertAutomationAction(slug, toInput(d, fields)), { success: "Automation saved.", onOk: onDone });
      }}
    >
      <FormField id="au-name" label="Name" error={fieldError(status, "name")}>
        <Input id="au-name" value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="Treatment completed → book recall" autoFocus />
      </FormField>

      <fieldset className="grid gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">When</legend>
        <NativeSelect aria-label="Trigger type" value={d.triggerType} onChange={(e) => set("triggerType", e.target.value as Draft["triggerType"])}>
          <option value="event">Something happens</option>
          <option value="date_field_due">A date field is coming up (checked daily)</option>
        </NativeSelect>
        {d.triggerType === "event" ? (
          <>
            <FormField id="au-event" label="Event">
              <NativeSelect id="au-event" value={d.event} onChange={(e) => setD({ ...d, event: e.target.value as DomainEvent, stageKey: "", condKey: "" })}>
                {DOMAIN_EVENTS.map((ev) => <option key={ev} value={ev}>{ev} — {EVENT_DESCRIPTIONS[ev]}</option>)}
              </NativeSelect>
            </FormField>
            {dealEvent && (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField id="au-pipeline" label="Pipeline">
                  <NativeSelect id="au-pipeline" value={d.pipelineKey} onChange={(e) => setD({ ...d, pipelineKey: e.target.value, stageKey: "" })}>
                    <option value="">Any pipeline</option>
                    {pipelines.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                  </NativeSelect>
                </FormField>
                {d.event === "stage.changed" && (
                  <FormField id="au-stage" label="Into stage">
                    <NativeSelect id="au-stage" value={d.stageKey} onChange={(e) => set("stageKey", e.target.value)}>
                      <option value="">Any stage</option>
                      {stages.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
                    </NativeSelect>
                  </FormField>
                )}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField id="au-cond-field" label={`Only if (${condTarget === "DEAL" ? t("deal.singular") : t("entity.singular")} field)`}>
                <NativeSelect id="au-cond-field" value={d.condKey} onChange={(e) => set("condKey", e.target.value)}>
                  <option value="">Always</option>
                  {condFields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </NativeSelect>
              </FormField>
              {d.condKey && (
                <>
                  <FormField id="au-cond-op" label="Condition">
                    <NativeSelect id="au-cond-op" value={d.condOp} onChange={(e) => set("condOp", e.target.value as CustomConditionOp)}>
                      {OPS.map(([o, l]) => <option key={o} value={o}>{l}</option>)}
                    </NativeSelect>
                  </FormField>
                  {!NO_VALUE.includes(d.condOp) && (
                    <FormField id="au-cond-value" label="Value">
                      {(() => {
                        const f = condFields.find((x) => x.key === d.condKey);
                        if (f?.options.length)
                          return (
                            <NativeSelect id="au-cond-value" value={d.condValue} onChange={(e) => set("condValue", e.target.value)}>
                              <option value="">Choose…</option>
                              {f.options.map((o) => <option key={o}>{o}</option>)}
                            </NativeSelect>
                          );
                        return <Input id="au-cond-value" value={d.condValue} onChange={(e) => set("condValue", e.target.value)} />;
                      })()}
                    </FormField>
                  )}
                </>
              )}
            </div>
            {d.extraWhere.length > 0 && <p className="text-xs text-muted-foreground">+ {d.extraWhere.length} more condition(s) from the template are kept.</p>}
          </>
        ) : (
          <div className="grid gap-3 sm:grid-cols-[6rem_8rem_minmax(0,1fr)_minmax(0,1fr)]">
            <FormField id="au-days" label="Days">
              <Input id="au-days" type="number" min={0} max={365} value={d.days} onChange={(e) => set("days", Number(e.target.value))} />
            </FormField>
            <FormField id="au-dir" label="Timing">
              <NativeSelect id="au-dir" value={d.direction} onChange={(e) => set("direction", e.target.value as Draft["direction"])}>
                <option value="before">before</option>
                <option value="after">after</option>
              </NativeSelect>
            </FormField>
            <FormField id="au-target" label="Record">
              <NativeSelect id="au-target" value={d.target} onChange={(e) => setD({ ...d, target: e.target.value as Draft["target"], fieldKey: "" })}>
                <option value="ENTITY">{t("entity.singular")}</option>
                <option value="DEAL">{t("deal.singular")} (open only)</option>
              </NativeSelect>
            </FormField>
            <FormField id="au-field" label="Date field" error={fieldError(status, "trigger.fieldKey")}>
              <NativeSelect id="au-field" value={d.fieldKey} onChange={(e) => set("fieldKey", e.target.value)}>
                <option value="">Choose…</option>
                {dateFields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
              </NativeSelect>
            </FormField>
          </div>
        )}
      </fieldset>

      <fieldset className="grid gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">Then</legend>
        <NativeSelect aria-label="Action" value={d.actionType} onChange={(e) => set("actionType", e.target.value as Draft["actionType"])}>
          <option value="create_task">Create a task</option>
          <option value="emit_webhook">Send a webhook event</option>
        </NativeSelect>
        {d.actionType === "create_task" ? (
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_8rem]">
            <FormField id="au-task" label="Task title" error={fieldError(status, "action.title")}>
              <Input id="au-task" value={d.taskTitle} onChange={(e) => set("taskTitle", e.target.value)} />
            </FormField>
            <FormField id="au-due" label="Due in days">
              <Input id="au-due" type="number" min={0} max={365} value={d.dueInDays} onChange={(e) => set("dueInDays", Number(e.target.value))} />
            </FormField>
            <FormField id="au-prio" label="Priority">
              <NativeSelect id="au-prio" value={d.priority} onChange={(e) => set("priority", e.target.value as Draft["priority"])}>
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
              </NativeSelect>
            </FormField>
          </div>
        ) : (
          <FormField id="au-hook" label="Event name" hint="resource.verb, e.g. recall.due — subscribe a webhook endpoint to it." error={fieldError(status, "action.event")}>
            <Input id="au-hook" value={d.webhookEvent} onChange={(e) => set("webhookEvent", e.target.value.trim())} className="font-mono" placeholder="recall.due" />
          </FormField>
        )}
        <p className="text-xs text-muted-foreground">Tasks are assigned to the record&apos;s owner, or to whoever triggered the event.</p>
      </fieldset>

      {preview && <p className="rounded-md bg-secondary px-3 py-2 text-sm" aria-live="polite"><Zap className="mr-1 inline size-3.5" aria-hidden />{preview}</p>}
      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <Button type="submit" disabled={pending || !d.name.trim()}>{pending ? "Saving…" : d.id ? "Save automation" : "Create automation"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}

export function AutomationSettings({ slug, automations, pipelines, fields }: { slug: string; automations: AutomationRowView[]; pipelines: SettingsPipeline[]; fields: SettingsField[] }) {
  const { t } = useNiche();
  const ctx: Ctx = { pipelines, fields, t };
  const [sheet, setSheet] = useState<Draft | null>(null);
  const { run, pending, status } = useRunner();

  return (
    <SettingsSection
      title="Automations"
      description="Simple “when → then” rules. Event rules run instantly with the change that caused them; date rules are checked once a day in your workspace time zone."
      actions={<Button type="button" onClick={() => setSheet(toDraft())}><Plus aria-hidden /> New automation</Button>}
    >
      <StatusLine status={status} className="-mt-2 text-xs empty:hidden" />
      {automations.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No automations yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {automations.map((a) => (
            <li key={a.id} className="grid gap-1 px-3 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:gap-3" data-automation={a.key}>
              <Switch checked={a.enabled} label={`${a.enabled ? "Disable" : "Enable"} ${a.name}`} disabled={pending} onChange={(v) => run(() => setAutomationEnabledAction(slug, a.id, v), { success: `${a.name} ${v ? "enabled" : "disabled"}.` })} />
              <div className="grid min-w-0 gap-0.5">
                <p className="font-medium">{a.name} {a.invalid && <Badge variant="secondary" className="text-destructive">Invalid — edit to fix</Badge>}</p>
                {a.trigger && a.action && (
                  <p className="text-sm text-muted-foreground">{describeTrigger(a.trigger, ctx)} → {describeAction(a.action)}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {a.runs30d ? `Ran ${a.runs30d}× in the last 30 days · last ${new Date(a.lastRunAt as string).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "Hasn't run in the last 30 days"}
                </p>
              </div>
              <span className="flex items-center gap-1">
                <Button type="button" variant="ghost" size="sm" onClick={() => setSheet(toDraft(a))} aria-label={`Edit ${a.name}`}><Pencil aria-hidden /> Edit</Button>
                <ConfirmButton label="Delete" confirmLabel="Delete automation" disabled={pending} onConfirm={() => run(() => deleteAutomationAction(slug, a.id), { success: `Deleted ${a.name}.` })} />
              </span>
            </li>
          ))}
        </ul>
      )}
      <Sheet open={sheet !== null} onClose={() => setSheet(null)} title={sheet?.id ? "Edit automation" : "New automation"} className="max-w-3xl">
        {sheet && <AutomationForm key={sheet.id ?? "new"} slug={slug} draft={sheet} ctx={ctx} onDone={() => setSheet(null)} />}
      </Sheet>
    </SettingsSection>
  );
}
