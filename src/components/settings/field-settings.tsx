"use client";

import { Archive, ArrowDown, ArrowUp, Pencil, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet } from "@/components/ui/sheet";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { FieldDefinitionInput } from "@/lib/validation/settings";
import { archiveCustomFieldAction, reorderCustomFieldsAction, upsertCustomFieldAction } from "@/server/actions/settings.actions";
import type { SettingsField } from "@/server/services/settings.service";
import { FIELD_TYPES, type FieldTarget, type FieldType } from "@/types/blueprint";
import { CheckboxField, SettingsSection, StatusLine, fieldError, useRunner } from "./kit";

export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: "Short text",
  textarea: "Long text",
  number: "Number",
  currency: "Money",
  date: "Date",
  datetime: "Date & time",
  boolean: "Yes / no",
  select: "Single choice",
  multiselect: "Multiple choice",
  email: "Email",
  phone: "Phone",
  url: "Link",
};

/** Form state: every text input is a string; the server schema coerces/blank-strips them. */
type Draft = {
  id?: string;
  target: FieldTarget;
  label: string;
  type: FieldType;
  optionsText: string;
  required: boolean;
  showOnCard: boolean;
  filterable: boolean;
  placeholder: string;
  helpText: string;
  section: string;
  min: string;
  max: string;
  pattern: string;
  patternMessage: string;
};

const toDraft = (target: FieldTarget, f?: SettingsField): Draft => ({
  id: f?.id,
  target,
  label: f?.label ?? "",
  type: f?.type ?? "text",
  optionsText: (f?.options ?? []).join("\n"),
  required: f?.required ?? false,
  showOnCard: f?.showOnCard ?? false,
  filterable: f?.filterable ?? false,
  placeholder: f?.placeholder ?? "",
  helpText: f?.helpText ?? "",
  section: f?.section ?? "",
  min: f?.min?.toString() ?? "",
  max: f?.max?.toString() ?? "",
  pattern: f?.pattern ?? "",
  patternMessage: f?.patternMessage ?? "",
});

function FieldForm({ slug, draft: initial, sections, onDone }: { slug: string; draft: Draft; sections: string[]; onDone: () => void }) {
  const [d, setD] = useState(initial);
  const { run, pending, status } = useRunner();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const isSelect = d.type === "select" || d.type === "multiselect";
  const isNumeric = d.type === "number" || d.type === "currency";
  const isText = d.type === "text" || d.type === "textarea";
  const editing = Boolean(d.id);
  const err = (k: string) => fieldError(status, k);

  return (
    <form
      className="grid gap-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const { optionsText, ...rest } = d;
        run(
          () =>
            upsertCustomFieldAction(slug, {
              ...(rest satisfies Omit<FieldDefinitionInput, "options">),
              options: optionsText.split("\n").map((o) => o.trim()).filter(Boolean),
            }),
          { success: (r) => `Saved field “${d.label}” (${r.key}).`, onOk: onDone },
        );
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="fd-label" label="Label" error={err("label")}>
          <Input id="fd-label" value={d.label} onChange={(e) => set("label", e.target.value)} autoFocus aria-invalid={!!err("label")} />
        </FormField>
        <FormField id="fd-type" label="Type" hint={editing ? "Fixed once created — stored values depend on it." : undefined}>
          <NativeSelect id="fd-type" value={d.type} disabled={editing} onChange={(e) => set("type", e.target.value as FieldType)}>
            {FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABEL[t]}</option>)}
          </NativeSelect>
        </FormField>
      </div>
      {isSelect && (
        <FormField id="fd-options" label="Options" hint="One per line. Removing an option doesn't change saved records." error={err("options")}>
          <Textarea id="fd-options" rows={5} value={d.optionsText} onChange={(e) => set("optionsText", e.target.value)} aria-invalid={!!err("options")} />
        </FormField>
      )}
      {isNumeric && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="fd-min" label="Minimum" error={err("min")}>
            <Input id="fd-min" type="number" value={d.min} onChange={(e) => set("min", e.target.value)} />
          </FormField>
          <FormField id="fd-max" label="Maximum" error={err("max")}>
            <Input id="fd-max" type="number" value={d.max} onChange={(e) => set("max", e.target.value)} />
          </FormField>
        </div>
      )}
      {isText && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="fd-pattern" label="Pattern (regex, optional)" error={err("pattern")}>
            <Input id="fd-pattern" value={d.pattern ?? ""} onChange={(e) => set("pattern", e.target.value)} placeholder="^[A-Z]{3}-\d{4}$" className="font-mono" aria-invalid={!!err("pattern")} />
          </FormField>
          <FormField id="fd-pattern-msg" label="Message when it doesn't match">
            <Input id="fd-pattern-msg" value={d.patternMessage ?? ""} onChange={(e) => set("patternMessage", e.target.value)} />
          </FormField>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="fd-section" label="Section" hint="Groups fields in forms and drawers.">
          <Input id="fd-section" list="fd-sections" value={d.section ?? ""} onChange={(e) => set("section", e.target.value)} />
          <datalist id="fd-sections">{sections.map((s) => <option key={s} value={s} />)}</datalist>
        </FormField>
        <FormField id="fd-placeholder" label="Placeholder">
          <Input id="fd-placeholder" value={d.placeholder ?? ""} onChange={(e) => set("placeholder", e.target.value)} />
        </FormField>
      </div>
      <FormField id="fd-help" label="Help text">
        <Input id="fd-help" value={d.helpText ?? ""} onChange={(e) => set("helpText", e.target.value)} />
      </FormField>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Behaviour</legend>
        <CheckboxField id="fd-required" label="Required" hint="Quick-add skips it; such cards show “Needs details”." checked={d.required ?? false} onChange={(v) => set("required", v)} />
        <CheckboxField id="fd-card" label="Show on Kanban cards" checked={d.showOnCard ?? false} onChange={(v) => set("showOnCard", v)} />
        <CheckboxField id="fd-filter" label="Filterable in lists" checked={d.filterable ?? false} onChange={(v) => set("filterable", v)} />
      </fieldset>
      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <Button type="submit" disabled={pending || !d.label.trim()}>{pending ? "Saving…" : editing ? "Save field" : "Add field"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}

export function FieldSettings({ slug, fields }: { slug: string; fields: SettingsField[] }) {
  const { t } = useNiche();
  const [target, setTarget] = useState<FieldTarget>("ENTITY");
  const [sheet, setSheet] = useState<Draft | null>(null);
  const { run, pending, status } = useRunner();
  const targetLabel: Record<FieldTarget, string> = { ENTITY: t("entity.plural"), DEAL: t("deal.plural"), BOOKING: t("booking.plural") };
  const live = fields.filter((f) => f.target === target && !f.archived);
  const archived = fields.filter((f) => f.target === target && f.archived);
  const sections = [...new Set(fields.filter((f) => f.target === target && f.section).map((f) => f.section as string))];
  const move = (i: number, dir: -1 | 1) => {
    const ids = live.map((f) => f.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    run(() => reorderCustomFieldsAction(slug, { target, ids }), { success: "Order saved." });
  };

  return (
    <SettingsSection
      title="Custom fields"
      description="Fields appear in forms, drawers, filters and Kanban cards. Keys never change, so integrations and KPIs keep working when you rename a label."
      actions={<Button type="button" onClick={() => setSheet(toDraft(target))}><Plus aria-hidden /> Add field</Button>}
    >
      <div className="-mx-4 sm:-mx-6">
        <Tabs
          tabs={(["ENTITY", "DEAL", "BOOKING"] as const).map((k) => ({ key: k, label: targetLabel[k], count: fields.filter((f) => f.target === k && !f.archived).length }))}
          value={target}
          onChange={setTarget}
        />
      </div>
      <StatusLine status={status} className="text-xs empty:hidden" />
      {live.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No custom fields for {targetLabel[target].toLowerCase()} yet.</p>
      ) : (
        <ol className="divide-y rounded-lg border" aria-label={`${targetLabel[target]} fields`}>
          {live.map((f, i) => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5" data-field={f.key}>
              <span className="font-medium">{f.label}</span>
              <Badge variant="secondary">{FIELD_TYPE_LABEL[f.type as FieldType] ?? f.type}</Badge>
              {f.required && <Badge variant="outline">Required</Badge>}
              {f.showOnCard && <Badge variant="outline">On card</Badge>}
              {f.filterable && <Badge variant="outline">Filter</Badge>}
              {f.isSystem && <Badge variant="lime" title="Came with your industry template">Template</Badge>}
              <code className="text-xs text-muted-foreground">{f.key}</code>
              {f.section && <span className="text-xs text-muted-foreground">· {f.section}</span>}
              <span className="ml-auto flex items-center gap-1">
                <Button type="button" variant="ghost" size="icon" disabled={pending || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${f.label} up`}><ArrowUp /></Button>
                <Button type="button" variant="ghost" size="icon" disabled={pending || i === live.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${f.label} down`}><ArrowDown /></Button>
                <Button type="button" variant="ghost" size="icon" onClick={() => setSheet(toDraft(target, f))} aria-label={`Edit ${f.label}`}><Pencil /></Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={pending}
                  onClick={() => run(() => archiveCustomFieldAction(slug, f.id, true), { success: `Archived “${f.label}”. Saved values are kept.` })}
                  aria-label={`Archive ${f.label}`}
                >
                  <Archive />
                </Button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {archived.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Archived ({archived.length})</summary>
          <ul className="mt-2 divide-y rounded-lg border">
            {archived.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2 text-muted-foreground">
                {f.label} <code className="text-xs">{f.key}</code>
                <Button type="button" variant="ghost" size="sm" className="ml-auto" disabled={pending} onClick={() => run(() => archiveCustomFieldAction(slug, f.id, false), { success: `Restored “${f.label}”.` })}>
                  <RotateCcw aria-hidden /> Restore
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Sheet open={sheet !== null} onClose={() => setSheet(null)} title={sheet?.id ? `Edit “${sheet.label}”` : `New ${targetLabel[target].toLowerCase()} field`} description={sheet?.id ? undefined : "The key is generated from the label and never changes."}>
        {sheet && <FieldForm key={sheet.id ?? "new"} slug={slug} draft={sheet} sections={sections} onDone={() => setSheet(null)} />}
      </Sheet>
    </SettingsSection>
  );
}
