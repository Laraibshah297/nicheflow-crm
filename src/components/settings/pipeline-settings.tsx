"use client";

import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { deleteStageAction, renamePipelineAction, reorderStagesAction, upsertStageAction } from "@/server/actions/settings.actions";
import type { SettingsPipeline } from "@/server/services/settings.service";
import { ConfirmButton, SettingsSection, StatusLine, fieldError, useRunner, type Status } from "./kit";

type Stage = SettingsPipeline["stages"][number];
type Kind = "open" | "won" | "lost";
const kindOf = (s: { isWon: boolean; isLost: boolean }): Kind => (s.isWon ? "won" : s.isLost ? "lost" : "open");

type Draft = { name: string; color: string; probability: number; kind: Kind };

function StageEditor({ idPrefix, draft, onChange, status }: { idPrefix: string; draft: Draft; onChange: (d: Draft) => void; status: Status }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_auto_minmax(0,1fr)_minmax(0,1.2fr)] sm:items-start">
      <FormField id={`${idPrefix}-name`} label="Stage name" error={fieldError(status, "name")}>
        <Input id={`${idPrefix}-name`} value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} aria-invalid={!!fieldError(status, "name")} />
      </FormField>
      <FormField id={`${idPrefix}-color`} label="Colour">
        <input id={`${idPrefix}-color`} type="color" value={draft.color} onChange={(e) => onChange({ ...draft, color: e.target.value.toUpperCase() })} className="h-9 w-14 cursor-pointer rounded-md border bg-transparent p-1" />
      </FormField>
      <FormField id={`${idPrefix}-prob`} label="Win probability %" hint={draft.kind !== "open" ? `Fixed at ${draft.kind === "won" ? 100 : 0}%` : undefined} error={fieldError(status, "probability")}>
        <Input
          id={`${idPrefix}-prob`}
          type="number"
          min={0}
          max={100}
          disabled={draft.kind !== "open"}
          value={draft.kind === "won" ? 100 : draft.kind === "lost" ? 0 : draft.probability}
          onChange={(e) => onChange({ ...draft, probability: Number(e.target.value) })}
        />
      </FormField>
      <FormField id={`${idPrefix}-kind`} label="Outcome" hint="Deals entering a won/lost stage are closed.">
        <NativeSelect id={`${idPrefix}-kind`} value={draft.kind} onChange={(e) => onChange({ ...draft, kind: e.target.value as Kind })}>
          <option value="open">Open stage</option>
          <option value="won">Won</option>
          <option value="lost">Lost</option>
        </NativeSelect>
      </FormField>
    </div>
  );
}

const toInput = (pipelineId: string, d: Draft, id?: string) => ({
  pipelineId,
  id,
  name: d.name,
  color: d.color,
  probability: d.probability,
  isWon: d.kind === "won",
  isLost: d.kind === "lost",
});

function StageRow({ slug, pipeline, stage, index }: { slug: string; pipeline: SettingsPipeline; stage: Stage; index: number }) {
  const { t } = useNiche();
  const { run, pending, status } = useRunner();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>({ name: stage.name, color: stage.color, probability: stage.probability, kind: kindOf(stage) });
  const [moveTo, setMoveTo] = useState("");
  const others = pipeline.stages.filter((s) => s.id !== stage.id);
  const move = (dir: -1 | 1) => {
    const ids = pipeline.stages.map((s) => s.id);
    [ids[index], ids[index + dir]] = [ids[index + dir], ids[index]];
    run(() => reorderStagesAction(slug, { pipelineId: pipeline.id, ids }), { success: `Moved “${stage.name}” ${dir < 0 ? "up" : "down"}.` });
  };
  const deals = t(stage.dealCount === 1 ? "deal.singular" : "deal.plural", { case: "lower" });
  const flagChange = kindOf(stage) !== draft.kind && stage.dealCount > 0;

  return (
    <li className="grid gap-3 rounded-lg border p-3" data-stage={stage.key}>
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} />
        <span className="font-medium">{stage.name}</span>
        {stage.isWon && <Badge>Won</Badge>}
        {stage.isLost && <Badge variant="secondary">Lost</Badge>}
        <span className="text-xs text-muted-foreground tabular-nums">{stage.probability}% · {stage.dealCount} {deals}</span>
        <code className="hidden text-xs text-muted-foreground sm:inline">{stage.key}</code>
        <span className="ml-auto flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon" disabled={pending || index === 0} onClick={() => move(-1)} aria-label={`Move ${stage.name} up`}><ArrowUp /></Button>
          <Button type="button" variant="ghost" size="icon" disabled={pending || index === pipeline.stages.length - 1} onClick={() => move(1)} aria-label={`Move ${stage.name} down`}><ArrowDown /></Button>
          <Button type="button" variant="ghost" size="icon" onClick={() => setEditing((e) => !e)} aria-expanded={editing} aria-label={`Edit ${stage.name}`}><Pencil /></Button>
          <ConfirmButton
            label={<Trash2 aria-hidden />}
            ariaLabel={`Delete ${stage.name}`}
            confirmLabel={stage.dealCount ? `Delete and move ${stage.dealCount}` : "Delete stage"}
            disabled={pending || pipeline.stages.length <= 2 || (stage.dealCount > 0 && !moveTo)}
            onConfirm={() => run(() => deleteStageAction(slug, { id: stage.id, moveDealsToStageId: moveTo || undefined }), { success: `Deleted “${stage.name}”.` })}
          />
        </span>
      </div>
      {stage.dealCount > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          To delete, first choose where its {stage.dealCount} {deals} go:
          <NativeSelect className="h-8 w-auto" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label={`Move ${stage.name}'s ${deals} to`}>
            <option value="">Choose a stage…</option>
            {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NativeSelect>
        </label>
      )}
      {editing && (
        <form
          className="grid gap-3 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => upsertStageAction(slug, toInput(pipeline.id, draft, stage.id)), {
              success: (d) => (d.reclassified ? `Saved. ${d.reclassified} ${t("deal.plural", { case: "lower" })} updated to match.` : "Stage saved."),
              onOk: () => setEditing(false),
            });
          }}
        >
          <StageEditor idPrefix={`stage-${stage.id}`} draft={draft} onChange={setDraft} status={status} />
          {flagChange && (
            <p className="text-xs text-muted-foreground">
              {stage.dealCount} {deals} in this stage will be {draft.kind === "open" ? "reopened" : `marked ${draft.kind}`}.
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>Save stage</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      )}
      <StatusLine status={status} className="min-h-0 text-xs empty:hidden" />
    </li>
  );
}

function AddStage({ slug, pipeline }: { slug: string; pipeline: SettingsPipeline }) {
  const empty: Draft = { name: "", color: "#64748B", probability: 20, kind: "open" };
  const [draft, setDraft] = useState<Draft>(empty);
  const [open, setOpen] = useState(false);
  const { run, pending, status } = useRunner();
  if (!open)
    return (
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} disabled={pipeline.stages.length >= 20}>
          <Plus aria-hidden /> Add stage
        </Button>
        <StatusLine status={status} className="mt-2 text-xs empty:hidden" />
      </div>
    );
  return (
    <form
      className="grid gap-3 rounded-lg border border-dashed p-3"
      aria-label={`Add a stage to ${pipeline.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        run(() => upsertStageAction(slug, toInput(pipeline.id, draft)), {
          success: `Added “${draft.name}”.`,
          onOk: () => {
            setDraft(empty);
            setOpen(false);
          },
        });
      }}
    >
      <StageEditor idPrefix={`new-${pipeline.id}`} draft={draft} onChange={setDraft} status={status} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending || !draft.name.trim()}>Add stage</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        <StatusLine status={status} className="text-xs" />
      </div>
    </form>
  );
}

function PipelineCard({ slug, pipeline }: { slug: string; pipeline: SettingsPipeline }) {
  const [name, setName] = useState(pipeline.name);
  const { run, pending, status } = useRunner();
  return (
    <SettingsSection
      id={`pipeline-${pipeline.key}`}
      title={pipeline.name}
      description={
        <>
          {pipeline.isDefault ? "Default pipeline · " : ""}
          Stage keys (shown in grey) are stable: KPIs, automations and webhook payloads refer to them, so renaming a stage is always safe.
        </>
      }
      actions={
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => renamePipelineAction(slug, { pipelineId: pipeline.id, name }), { success: "Pipeline renamed." });
          }}
        >
          <Input aria-label={`Rename ${pipeline.name}`} value={name} onChange={(e) => setName(e.target.value)} className="h-8 w-48" />
          <Button type="submit" size="sm" variant="outline" disabled={pending || !name.trim() || name === pipeline.name}>Rename</Button>
        </form>
      }
    >
      <StatusLine status={status} className="-mt-2 text-xs empty:hidden" />
      <ol className="grid gap-2" aria-label={`${pipeline.name} stages`}>
        {pipeline.stages.map((s, i) => (
          <StageRow key={`${s.id}:${i}:${s.name}:${s.color}:${s.probability}:${kindOf(s)}`} slug={slug} pipeline={pipeline} stage={s} index={i} />
        ))}
      </ol>
      <AddStage slug={slug} pipeline={pipeline} />
    </SettingsSection>
  );
}

export function PipelineSettings({ slug, pipelines }: { slug: string; pipelines: SettingsPipeline[] }) {
  return (
    <div className="grid gap-6">
      {pipelines.map((p) => <PipelineCard key={p.id} slug={slug} pipeline={p} />)}
    </div>
  );
}
