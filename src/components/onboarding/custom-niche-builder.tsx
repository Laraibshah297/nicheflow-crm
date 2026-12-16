"use client";

import { AlertTriangle, ArrowDown, ArrowUp, Download, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { useId, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  buildBlueprint, draftFromBlueprint, keyFromLabel, kpiOptions, MAX_FIELDS, MAX_KPIS, MAX_STAGES, parseImportedBlueprint,
  type BuilderDraft, type DraftField, type DraftStage,
} from "@/lib/custom-builder";
import { cn } from "@/lib/utils";
import { nicheTemplateAction } from "@/server/actions/workspace.actions";
import { FIELD_TYPES, TERM_KEYS, type FieldTarget, type NicheBlueprint, type TermKey } from "@/types/blueprint";

export type BuilderState = { draft: BuilderDraft; base: NicheBlueprint };

const TERM_HINT: Record<TermKey, string> = {
  entity: "The people or companies you serve",
  deal: "What moves through your pipeline",
  booking: "Appointments, visits, sessions",
  resource: "What a booking uses (room, chair, bay)",
  task: "To-dos",
  quote: "Estimates you send",
  invoice: "Bills you send",
  pipeline: "The board itself",
};
const TYPE_LABEL: Record<string, string> = {
  text: "Text", textarea: "Long text", number: "Number", currency: "Money", date: "Date", datetime: "Date & time",
  boolean: "Yes / no", select: "Choice", multiselect: "Multiple choice", email: "Email", phone: "Phone", url: "Link",
};

/** Step 3 of onboarding when "Custom" is picked: start from blank / a niche / JSON, then edit. */
export function CustomNicheBuilder({ value, onChange, niches }: {
  value: BuilderState;
  onChange: (next: BuilderState) => void;
  niches: { key: string; name: string }[];
}) {
  const { draft, base } = value;
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [startFrom, setStartFrom] = useState("custom");
  const [loading, startLoading] = useTransition();
  const [notice, setNotice] = useState<{ tone: "error" | "info"; text: string; list?: string[] } | null>(null);
  const built = useMemo(() => buildBlueprint(draft, base), [draft, base]);
  const options = useMemo(() => kpiOptions(draft, base), [draft, base]);
  const t = draft.terminology;

  const set = (patch: Partial<BuilderDraft>) => onChange({ base, draft: { ...draft, ...patch } });
  const setStage = (i: number, patch: Partial<DraftStage>) => {
    const stages = draft.stages.map((s, j) => {
      if (j !== i) return s;
      const next = { ...s, ...patch };
      if (s.fresh && patch.name !== undefined) next.key = keyFromLabel(patch.name || "stage", draft.stages.filter((_, k) => k !== i).map((x) => x.key), "stage");
      return next;
    });
    set({ stages });
  };
  const moveStage = (i: number, dir: -1 | 1) => {
    const stages = [...draft.stages];
    const j = i + dir;
    if (j < 0 || j >= stages.length) return;
    [stages[i], stages[j]] = [stages[j], stages[i]];
    set({ stages });
  };
  const addStage = () => {
    const at = draft.stages.findIndex((s) => s.outcome);
    const stage: DraftStage = { key: keyFromLabel("new stage", draft.stages.map((s) => s.key), "stage"), name: "", probability: 50, outcome: null, fresh: true };
    const stages = [...draft.stages];
    stages.splice(at === -1 ? stages.length : at, 0, stage);
    set({ stages });
  };
  const setField = (i: number, patch: Partial<DraftField>) => {
    const fields = draft.fields.map((f, j) => {
      if (j !== i) return f;
      const next = { ...f, ...patch };
      if (f.fresh && (patch.label !== undefined || patch.target !== undefined)) {
        const others = draft.fields.filter((x, k) => k !== i && x.target === next.target).map((x) => x.key);
        next.key = keyFromLabel(next.label || "field", others, "field");
      }
      return next;
    });
    set({ fields });
  };
  const addField = () => {
    const others = draft.fields.filter((f) => f.target === "ENTITY").map((f) => f.key);
    set({ fields: [...draft.fields, { key: keyFromLabel("field", others, "field"), label: "", type: "text", target: "ENTITY", required: false, options: [], fresh: true }] });
  };
  const toggleKpi = (key: string, on: boolean) => set({ kpis: on ? [...draft.kpis, key].slice(0, MAX_KPIS) : draft.kpis.filter((k) => k !== key) });

  function load() {
    setNotice(null);
    startLoading(async () => {
      const res = await nicheTemplateAction(startFrom);
      if (!res.ok) return setNotice({ tone: "error", text: res.error });
      onChange({ base: res.data, draft: draftFromBlueprint(res.data) });
      setNotice({ tone: "info", text: startFrom === "custom" ? "Started from a blank niche." : `Loaded ${res.data.name}. Edit anything below.` });
    });
  }

  async function importFile(file: File) {
    setNotice(null);
    if (file.size > 512 * 1024) return setNotice({ tone: "error", text: "That file is larger than 512 KB." });
    let json: unknown;
    try {
      json = JSON.parse(await file.text());
    } catch {
      return setNotice({ tone: "error", text: `${file.name} is not valid JSON.` });
    }
    const r = parseImportedBlueprint(json);
    if ("errors" in r) return setNotice({ tone: "error", text: `${file.name} isn't a valid NicheFlow niche:`, list: r.errors });
    onChange({ base: r.blueprint, draft: draftFromBlueprint(r.blueprint) });
    setNotice({ tone: "info", text: `Imported ${r.blueprint.name} from ${file.name}.` });
  }

  function downloadJson() {
    const blob = new Blob([JSON.stringify(built.blueprint, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${keyFromLabel(draft.name || "custom", []).replace(/_/g, "-")}.nicheflow.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const targetLabel = (target: FieldTarget) => (target === "ENTITY" ? t.entity.singular : target === "DEAL" ? t.deal.singular : t.booking.singular);

  return (
    <div className="grid gap-4" data-builder>
      <Card>
        <CardHeader><CardTitle className="text-base">Start from</CardTitle></CardHeader>
        <CardContent className="grid gap-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">Template</span>
              <NativeSelect id={`${uid}-start`} value={startFrom} onChange={(e) => setStartFrom(e.target.value)} className="w-56">
                <option value="custom">Blank</option>
                {niches.filter((n) => n.key !== "custom").map((n) => <option key={n.key} value={n.key}>{n.name}</option>)}
              </NativeSelect>
            </label>
            <Button type="button" variant="outline" onClick={load} disabled={loading}>
              {loading && <Loader2 className="animate-spin" />} Load template
            </Button>
            <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload /> Import JSON
            </Button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-label="Import niche JSON file"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
            <Button type="button" variant="ghost" onClick={downloadJson} disabled={built.errors.length > 0}>
              <Download /> Download JSON
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Loading a template or a file replaces what you have edited here.</p>
          {notice && (
            <div role={notice.tone === "error" ? "alert" : "status"} className={cn("rounded-md border px-3 py-2 text-sm", notice.tone === "error" ? "border-destructive/40 bg-destructive/10 text-destructive" : "text-muted-foreground")}>
              {notice.text}
              {notice.list && <ul className="mt-1 list-disc pl-5 text-xs">{notice.list.map((l) => <li key={l}>{l}</li>)}</ul>}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Name & vocabulary</CardTitle></CardHeader>
        <CardContent className="grid gap-4">
          <label className="grid max-w-sm gap-1.5 text-sm">
            <span className="font-medium">Niche name</span>
            <Input value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="Yoga Studio" />
          </label>
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Terminology</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th scope="col" className="py-1.5 pr-3 font-medium">Term</th><th scope="col" className="py-1.5 pr-3 font-medium">Singular</th><th scope="col" className="py-1.5 font-medium">Plural</th></tr>
              </thead>
              <tbody>
                {TERM_KEYS.map((k) => (
                  <tr key={k}>
                    <th scope="row" className="py-1 pr-3 text-left font-normal">
                      <span className="block capitalize">{k}</span>
                      <span className="block text-xs text-muted-foreground">{TERM_HINT[k]}</span>
                    </th>
                    {(["singular", "plural"] as const).map((form) => (
                      <td key={form} className="py-1 pr-3">
                        <Input aria-label={`${k} ${form}`} value={t[k][form]} maxLength={40} className="min-w-32"
                          onChange={(e) => set({ terminology: { ...t, [k]: { ...t[k], [form]: e.target.value } } })} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{t.pipeline.singular} & stages</CardTitle></CardHeader>
        <CardContent className="grid gap-3">
          <label className="grid max-w-sm gap-1.5 text-sm">
            <span className="font-medium">{t.pipeline.singular} name</span>
            <Input value={draft.pipelineName} maxLength={60} onChange={(e) => set({ pipelineName: e.target.value })} />
          </label>
          <ol className="grid gap-2" aria-label="Stages">
            {draft.stages.map((s, i) => (
              <li key={`${i}-${s.fresh ? "n" : s.key}`} data-stage={i} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_6rem_8rem_auto]">
                <Input aria-label={`Stage ${i + 1} name`} value={s.name} maxLength={60} placeholder="Stage name" onChange={(e) => setStage(i, { name: e.target.value })} />
                <div className="flex items-center gap-1 sm:order-last">
                  <Button type="button" variant="ghost" size="icon" aria-label={`Move stage ${i + 1} up`} disabled={i === 0} onClick={() => moveStage(i, -1)}><ArrowUp /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Move stage ${i + 1} down`} disabled={i === draft.stages.length - 1} onClick={() => moveStage(i, 1)}><ArrowDown /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove stage ${i + 1}`} disabled={draft.stages.length <= 2} onClick={() => set({ stages: draft.stages.filter((_, j) => j !== i) })}><Trash2 /></Button>
                </div>
                <Input aria-label={`Stage ${i + 1} win probability (%)`} type="number" min={0} max={100} value={s.probability}
                  onChange={(e) => setStage(i, { probability: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) })} />
                <NativeSelect aria-label={`Stage ${i + 1} outcome`} value={s.outcome ?? ""}
                  onChange={(e) => {
                    const outcome = (e.target.value || null) as DraftStage["outcome"];
                    setStage(i, { outcome, probability: outcome === "won" ? 100 : outcome === "lost" ? 0 : s.probability });
                  }}>
                  <option value="">Open</option>
                  <option value="won">Won</option>
                  <option value="lost">Lost</option>
                </NativeSelect>
              </li>
            ))}
          </ol>
          <div><Button type="button" variant="outline" size="sm" onClick={addStage} disabled={draft.stages.length >= MAX_STAGES}><Plus /> Add stage</Button></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Custom fields</CardTitle></CardHeader>
        <CardContent className="grid gap-3">
          {draft.fields.length === 0 && <p className="text-sm text-muted-foreground">No custom fields yet. Name, email, phone and tags are built in.</p>}
          <ul className="grid gap-2" aria-label="Fields">
            {draft.fields.map((f, i) => (
              <li key={`${i}-${f.fresh ? "n" : `${f.target}:${f.key}`}`} data-field={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_9rem_9rem_auto_auto] sm:items-center">
                <Input aria-label={`Field ${i + 1} label`} value={f.label} maxLength={60} placeholder="Label" onChange={(e) => setField(i, { label: e.target.value })} />
                <NativeSelect aria-label={`Field ${i + 1} type`} value={f.type} onChange={(e) => setField(i, { type: e.target.value as DraftField["type"] })}>
                  {FIELD_TYPES.map((ty) => <option key={ty} value={ty}>{TYPE_LABEL[ty]}</option>)}
                </NativeSelect>
                <NativeSelect aria-label={`Field ${i + 1} belongs to`} value={f.target} disabled={!f.fresh} onChange={(e) => setField(i, { target: e.target.value as FieldTarget })}>
                  {(["ENTITY", "DEAL", "BOOKING"] as const).map((tg) => <option key={tg} value={tg}>{targetLabel(tg)}</option>)}
                </NativeSelect>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} />
                  Required
                </label>
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove field ${i + 1}`} onClick={() => set({ fields: draft.fields.filter((_, j) => j !== i) })}><Trash2 /></Button>
                {(f.type === "select" || f.type === "multiselect") && (
                  <Input aria-label={`Field ${i + 1} options (comma-separated)`} className="sm:col-span-5" placeholder="Options, comma-separated: Gold, Silver, Bronze"
                    defaultValue={f.options.join(", ")}
                    onBlur={(e) => setField(i, { options: e.target.value.split(",").map((o) => o.trim()).filter(Boolean).slice(0, 100) })} />
                )}
              </li>
            ))}
          </ul>
          <div><Button type="button" variant="outline" size="sm" onClick={addField} disabled={draft.fields.length >= MAX_FIELDS}><Plus /> Add field</Button></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Dashboard KPIs</CardTitle>
          <p className="text-xs text-muted-foreground">{draft.kpis.length} of {MAX_KPIS} selected</p>
        </CardHeader>
        <CardContent>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="sr-only">Dashboard KPIs</legend>
            {options.map((k) => {
              const on = draft.kpis.includes(k.key);
              return (
                <label key={k.key} className={cn("flex items-center gap-2 rounded-md border px-3 py-2 text-sm", on && "border-primary/50")}>
                  <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={on} disabled={!on && draft.kpis.length >= MAX_KPIS} onChange={(e) => toggleKpi(k.key, e.target.checked)} />
                  {k.label}
                </label>
              );
            })}
          </fieldset>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{t.resource.plural}</CardTitle></CardHeader>
        <CardContent>
          <label className="grid gap-1.5 text-sm">
            <span className="text-muted-foreground">Optional. What a {t.booking.singular.toLowerCase()} can use, comma-separated (e.g. Room 1, Room 2).</span>
            <Input aria-label={`${t.resource.plural} (comma-separated)`} defaultValue={draft.bookingResources.join(", ")} key={draft.bookingResources.join("|")}
              onBlur={(e) => set({ bookingResources: e.target.value.split(",").map((r) => r.trim()).filter(Boolean).slice(0, 50) })} />
          </label>
        </CardContent>
      </Card>

      {(built.errors.length > 0 || built.dropped.length > 0) && (
        <div role={built.errors.length ? "alert" : "status"} className={cn("rounded-lg border px-4 py-3 text-sm", built.errors.length ? "border-destructive/40 bg-destructive/10" : "border-amber-500/40 bg-amber-500/10")}>
          {built.errors.length > 0 && (
            <>
              <p className="flex items-center gap-2 font-medium text-destructive"><AlertTriangle className="size-4" aria-hidden /> Fix these to continue</p>
              <ul className="mt-1 list-disc pl-6">{built.errors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}</ul>
            </>
          )}
          {built.dropped.length > 0 && <p className={cn(built.errors.length && "mt-2")}>Removed because they used a stage or field you deleted: {built.dropped.join(", ")}.</p>}
        </div>
      )}
    </div>
  );
}
