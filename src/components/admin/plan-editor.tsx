"use client";

import { useState } from "react";
import { StatusLine, useRunner } from "@/components/settings/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { PLAN_KEYS, PLANS, TRIAL_DAYS } from "@/config/plans";
import { setWorkspacePlanAction } from "@/server/actions/operator.actions";

type Initial = { plan: string; until: string; trial: boolean; note: string };

const addDays = (from: Date, days: number) => new Date(from.getTime() + days * 86_400_000).toISOString().slice(0, 10);

/** One workspace row's plan form on /admin. */
export function PlanEditor({ slug, initial }: { slug: string; initial: Initial }) {
  const [v, setV] = useState(initial);
  const { run, pending, status } = useRunner();
  const id = (k: string) => `${slug}-${k}`;
  const quick = (label: string, days: number) => (
    <Button type="button" variant="outline" size="sm" onClick={() => setV((s) => ({ ...s, until: addDays(new Date(), days), trial: false, plan: s.plan === "free" ? "pro" : s.plan }))}>
      {label}
    </Button>
  );
  return (
    <form
      className="grid gap-3"
      data-plan-editor={slug}
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => setWorkspacePlanAction(slug, v), { success: "Saved." });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[10rem_11rem_auto] sm:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor={id("plan")}>Plan</Label>
          <NativeSelect id={id("plan")} name="plan" value={v.plan} onChange={(e) => setV({ ...v, plan: e.target.value })}>
            {PLAN_KEYS.map((k) => (
              <option key={k} value={k}>{PLANS[k].name}</option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={id("until")}>Paid until (UTC)</Label>
          <Input id={id("until")} name="until" type="date" value={v.until} disabled={v.plan === "free"} onChange={(e) => setV({ ...v, until: e.target.value })} />
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={v.trial} disabled={v.plan === "free"} onChange={(e) => setV({ ...v, trial: e.target.checked })} /> Trial
        </label>
      </div>
      <div className="flex flex-wrap gap-2" aria-label="Quick dates">
        {quick("+1 month", 31)}
        {quick("+1 year", 366)}
        <Button type="button" variant="outline" size="sm" onClick={() => setV((s) => ({ ...s, plan: "pro", trial: true, until: addDays(new Date(), TRIAL_DAYS) }))}>
          New {TRIAL_DAYS}-day trial
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setV((s) => ({ ...s, until: "" }))} disabled={v.plan === "free"}>
          No end date
        </Button>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={id("note")}>Note (invoice number, payment reference)</Label>
        <Input id={id("note")} name="note" value={v.note} maxLength={500} onChange={(e) => setV({ ...v, note: e.target.value })} />
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save plan"}</Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}
