"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { EntityPicker } from "@/components/crm/entity-picker";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { TASK_PRIORITIES, type CreateTaskInput } from "@/lib/validation/records";
import { entityDealsAction } from "@/server/actions/deal.actions";
import { createTaskAction } from "@/server/actions/record.actions";
import { updateTaskAction } from "@/server/actions/task.actions";
import type { TaskView } from "@/server/services/task.service";

const PRIORITY_LABEL = { LOW: "Low", MEDIUM: "Medium", HIGH: "High" } as const;

/** Create/edit a task. Due time is optional: without it the task is due all day. */
export function TaskForm({ initial, onSaved, onCancel }: { initial?: TaskView; onSaved: (id: string) => void; onCancel: () => void }) {
  const { t, workspace, config } = useNiche();
  const [v, setV] = useState<Required<CreateTaskInput>>({
    title: initial?.title ?? "",
    description: initial?.description ?? "",
    dueAt: initial?.dueDate ?? "",
    dueTime: initial?.dueTime ?? "",
    priority: initial?.priority ?? "MEDIUM",
    assigneeId: initial ? (initial.assignee?.id ?? "") : "",
    entityId: initial?.entity?.id ?? "",
    dealId: initial?.deal?.id ?? "",
  });
  const [entityName, setEntityName] = useState(initial?.entity?.name ?? "");
  const [deals, setDeals] = useState<{ id: string; title: string }[]>(initial?.deal ? [initial.deal] : []);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof CreateTaskInput>(k: K, value: Required<CreateTaskInput>[K]) => setV((s) => ({ ...s, [k]: value }));

  useEffect(() => {
    if (!v.entityId) return setDeals([]);
    let live = true;
    entityDealsAction(workspace.slug, v.entityId).then((res) => {
      if (live && res.ok) setDeals(res.data);
    });
    return () => { live = false; };
  }, [v.entityId, workspace.slug]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setFormError(null);
    startTransition(async () => {
      const res = initial ? await updateTaskAction(workspace.slug, initial.id, v) : await createTaskAction(workspace.slug, v);
      if (!res.ok) {
        setErrors(Object.fromEntries(Object.entries(res.fieldErrors ?? {}).map(([k, m]) => [k, m?.[0]])));
        return setFormError(res.error);
      }
      onSaved(res.data.id);
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4 p-5" noValidate>
      <FormField id="tk-title" label="Title" error={errors.title}>
        <Input id="tk-title" value={v.title} onChange={(e) => set("title", e.target.value)} aria-invalid={!!errors.title} autoFocus={!initial} />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField id="tk-date" label="Due date" error={errors.dueAt}>
          <Input id="tk-date" type="date" value={v.dueAt} onChange={(e) => set("dueAt", e.target.value)} aria-invalid={!!errors.dueAt} />
        </FormField>
        <FormField id="tk-time" label="Time" hint={`Optional · ${workspace.timezone}`} error={errors.dueTime}>
          <Input id="tk-time" type="time" step={300} value={v.dueTime} onChange={(e) => set("dueTime", e.target.value)} />
        </FormField>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <FormField id="tk-priority" label="Priority">
          <NativeSelect id="tk-priority" value={v.priority} onChange={(e) => set("priority", e.target.value as (typeof TASK_PRIORITIES)[number])}>
            {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </NativeSelect>
        </FormField>
        <FormField id="tk-assignee" label="Assigned to" error={errors.assigneeId}>
          <NativeSelect id="tk-assignee" value={v.assigneeId} onChange={(e) => set("assigneeId", e.target.value)}>
            {!initial && <option value="">Me</option>}
            {initial && <option value="">Unassigned</option>}
            {config.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </NativeSelect>
        </FormField>
      </div>
      <FormField id="tk-entity" label={`${t("entity.singular")} (optional)`} error={errors.entityId}>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <EntityPicker
              id="tk-entity"
              value={v.entityId}
              label={entityName}
              onChange={(id, name) => {
                setEntityName(name);
                setV((s) => ({ ...s, entityId: id, dealId: "" }));
              }}
            />
          </div>
          {v.entityId && (
            <Button type="button" variant="ghost" onClick={() => { setEntityName(""); setV((s) => ({ ...s, entityId: "", dealId: "" })); }}>
              Clear
            </Button>
          )}
        </div>
      </FormField>
      {v.entityId && deals.length > 0 && (
        <FormField id="tk-deal" label={`${t("deal.singular")} (optional)`} error={errors.dealId}>
          <NativeSelect id="tk-deal" value={v.dealId} onChange={(e) => set("dealId", e.target.value)}>
            <option value="">None</option>
            {deals.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </NativeSelect>
        </FormField>
      )}
      <FormField id="tk-description" label="Notes" error={errors.description}>
        <Textarea id="tk-description" rows={4} value={v.description} onChange={(e) => set("description", e.target.value)} />
      </FormField>
      {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button disabled={pending}>
          {pending && <Loader2 className="animate-spin" />}
          {initial ? "Save changes" : t.action("new", "task")}
        </Button>
      </div>
    </form>
  );
}
