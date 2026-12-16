"use client";

import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { serviceIdFrom, WEEKDAYS, type BookingPageConfig, type BookingServiceConfig } from "@/lib/booking-page";
import { saveBookingPageAction } from "@/server/actions/public-booking.actions";
import { CheckboxField, CopyButton, SettingsSection, StatusLine, Switch, fieldError, useRunner } from "./kit";

type Props = {
  slug: string;
  publicUrl: string;
  initial: BookingPageConfig;
  resources: string[];
  members: Array<{ id: string; name: string; role: string }>;
  currency: string;
  timezone: string;
};

/** Settings → Booking page: services, opening hours and rules for `/book/[slug]`. */
export function BookingPageForm({ slug, publicUrl, initial, resources, members, currency, timezone }: Props) {
  const { t } = useNiche();
  const [v, setV] = useState<BookingPageConfig>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const { run, pending, status } = useRunner();
  const dirty = JSON.stringify(v) !== saved;
  const noun = t("booking.plural", { case: "lower" });
  const err = (k: string) => fieldError(status, k);

  const setService = (i: number, patch: Partial<BookingServiceConfig>) => setV({ ...v, services: v.services.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const move = (i: number, d: -1 | 1) => {
    const list = [...v.services];
    [list[i], list[i + d]] = [list[i + d], list[i]];
    setV({ ...v, services: list });
  };
  const addService = () => {
    const name = `Service ${v.services.length + 1}`;
    setV({ ...v, services: [...v.services, { id: serviceIdFrom(name, v.services.map((s) => s.id)), name, durationMinutes: 30, description: "", price: null, resource: null, memberIds: [] }] });
  };

  return (
    <form
      className="grid grid-cols-1 gap-6"
      noValidate
      data-booking-page-form
      onSubmit={(e) => {
        e.preventDefault();
        // Services added in this session take their id from their name (ids are stable once saved).
        const savedIds = new Set((JSON.parse(saved) as BookingPageConfig).services.map((s) => s.id));
        const taken: string[] = v.services.filter((s) => savedIds.has(s.id)).map((s) => s.id);
        const next = {
          ...v,
          services: v.services.map((s) => {
            if (savedIds.has(s.id)) return s;
            const id = serviceIdFrom(s.name, taken);
            taken.push(id);
            return { ...s, id };
          }),
        };
        run(() => saveBookingPageAction(slug, next), {
          success: next.enabled ? "Saved. Your booking page is live." : "Saved. The booking page is off.",
          onOk: () => {
            setV(next);
            setSaved(JSON.stringify(next));
          },
        });
      }}
    >
      <SettingsSection
        title="Public booking page"
        description={`Let clients book ${noun} themselves. New ${noun} land in your calendar, notify the assigned person, and email the client a link to cancel.`}
        actions={
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch id="bp-enabled" checked={v.enabled} onChange={(c) => setV({ ...v, enabled: c })} label="Booking page on" />
            <span data-booking-page-state>{v.enabled ? "On" : "Off"}</span>
          </label>
        }
      >
        <div className="grid grid-cols-1 gap-2 rounded-lg border bg-muted/40 p-3 sm:grid-cols-[1fr_auto] sm:items-center">
          <code className="truncate text-sm" data-booking-page-url>{publicUrl}</code>
          <div className="flex gap-2">
            <CopyButton text={publicUrl} label="Copy link" />
            {initial.enabled && (
              <Button asChild variant="outline" size="sm">
                <a href={publicUrl} target="_blank" rel="noreferrer"><ExternalLink aria-hidden /> Open</a>
              </Button>
            )}
          </div>
        </div>
        {!initial.enabled && <p className="text-xs text-muted-foreground">The link shows “not found” until you turn the page on and save.</p>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField id="bp-title" label="Heading" hint="Default: “Book with <workspace name>”." error={err("title")}>
            <Input id="bp-title" value={v.title} maxLength={80} onChange={(e) => setV({ ...v, title: e.target.value })} />
          </FormField>
          <FormField id="bp-intro" label="Intro" error={err("intro")}>
            <Textarea id="bp-intro" rows={2} value={v.intro} maxLength={1000} onChange={(e) => setV({ ...v, intro: e.target.value })} />
          </FormField>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Services"
        description="What clients can book. A service can occupy a resource and be offered by specific people; a slot is free only when they are."
        actions={<Button type="button" variant="outline" size="sm" onClick={addService} disabled={v.services.length >= 20} data-bp-add-service><Plus aria-hidden /> Add service</Button>}
      >
        {err("services") && <p role="alert" className="text-sm text-destructive">{err("services")}</p>}
        {v.services.length === 0 && <p className="text-sm text-muted-foreground">No services yet.</p>}
        <ol className="grid grid-cols-1 gap-3">
          {v.services.map((s, i) => (
            <li key={s.id} className="grid grid-cols-1 gap-3 rounded-lg border p-3" data-bp-service={s.id}>
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[2fr_1fr_1fr]">
                <FormField id={`bp-s${i}-name`} label="Name" error={err(`services.${i}.name`)}>
                  <Input id={`bp-s${i}-name`} value={s.name} maxLength={80} onChange={(e) => setService(i, { name: e.target.value })} />
                </FormField>
                <FormField id={`bp-s${i}-dur`} label="Minutes" error={err(`services.${i}.durationMinutes`)}>
                  <Input id={`bp-s${i}-dur`} type="number" inputMode="numeric" min={5} max={480} step={5} value={s.durationMinutes} onChange={(e) => setService(i, { durationMinutes: Number(e.target.value) })} />
                </FormField>
                <FormField id={`bp-s${i}-price`} label={`Price (${currency})`} hint="Shown only. Optional." error={err(`services.${i}.price`)}>
                  <Input id={`bp-s${i}-price`} type="number" inputMode="decimal" min={0} step="0.01" value={s.price ?? ""} onChange={(e) => setService(i, { price: e.target.value === "" ? null : Number(e.target.value) })} />
                </FormField>
              </div>
              <FormField id={`bp-s${i}-desc`} label="Description" error={err(`services.${i}.description`)}>
                <Input id={`bp-s${i}-desc`} value={s.description} maxLength={300} onChange={(e) => setService(i, { description: e.target.value })} />
              </FormField>
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                <FormField id={`bp-s${i}-res`} label="Resource" hint={resources.length ? undefined : "Add resources in Settings → General."}>
                  <NativeSelect id={`bp-s${i}-res`} value={s.resource ?? ""} onChange={(e) => setService(i, { resource: e.target.value || null })}>
                    <option value="">None</option>
                    {resources.map((r) => <option key={r}>{r}</option>)}
                    {s.resource && !resources.includes(s.resource) && <option value={s.resource}>{s.resource} (removed)</option>}
                  </NativeSelect>
                </FormField>
                <fieldset className="grid gap-2">
                  <legend className="mb-2 text-sm font-medium">Offered by</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {members.map((m) => (
                      <CheckboxField
                        key={m.id} id={`bp-s${i}-m-${m.id}`} label={m.name} checked={s.memberIds.includes(m.id)}
                        onChange={(c) => setService(i, { memberIds: c ? [...s.memberIds, m.id] : s.memberIds.filter((x) => x !== m.id) })}
                      />
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">None ticked: nobody is assigned{s.resource ? "" : ", and any other booking blocks the time"}.</p>
                </fieldset>
              </div>
              <div className="flex flex-wrap justify-end gap-1">
                <Button type="button" variant="ghost" size="sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${s.name} up`}><ArrowUp aria-hidden /></Button>
                <Button type="button" variant="ghost" size="sm" disabled={i === v.services.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${s.name} down`}><ArrowDown aria-hidden /></Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setV({ ...v, services: v.services.filter((_, j) => j !== i) })}><Trash2 aria-hidden /> Remove</Button>
              </div>
            </li>
          ))}
        </ol>
      </SettingsSection>

      <SettingsSection title="Opening hours" description={`Times clients can book, in the workspace time zone (${timezone.replace(/_/g, " ")}).`}>
        {err("hours") && <p role="alert" className="text-sm text-destructive">{err("hours")}</p>}
        <div className="grid grid-cols-1 gap-2">
          {WEEKDAYS.map((d, i) => {
            const h = v.hours[i];
            const setDay = (patch: Partial<typeof h>) => setV({ ...v, hours: v.hours.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            const e = err(`hours.${i}.end`) ?? err(`hours.${i}.start`);
            return (
              <div key={d} className="grid grid-cols-[7.5rem_1fr] items-center gap-3" data-bp-day={i}>
                <CheckboxField id={`bp-d${i}`} label={d} checked={h.open} onChange={(c) => setDay({ open: c })} />
                {h.open ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input type="time" aria-label={`${d} opens`} className="w-32" value={h.start} onChange={(ev) => setDay({ start: ev.target.value })} />
                    <span className="text-muted-foreground">to</span>
                    <Input type="time" aria-label={`${d} closes`} className="w-32" value={h.end} onChange={(ev) => setDay({ end: ev.target.value })} aria-invalid={!!e} />
                    {e && <span role="alert" className="text-xs text-destructive">{e}</span>}
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">Closed</span>
                )}
              </div>
            );
          })}
        </div>
      </SettingsSection>

      <SettingsSection title="Rules">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField id="bp-step" label="Start times every">
            <NativeSelect id="bp-step" value={v.slotStepMinutes} onChange={(e) => setV({ ...v, slotStepMinutes: Number(e.target.value) as 15 | 30 | 60 })}>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>Hour</option>
            </NativeSelect>
          </FormField>
          <FormField id="bp-notice" label="Minimum notice (hours)" error={err("minNoticeHours")}>
            <Input id="bp-notice" type="number" min={0} max={168} value={v.minNoticeHours} onChange={(e) => setV({ ...v, minNoticeHours: Number(e.target.value) })} />
          </FormField>
          <FormField id="bp-ahead" label="Book up to (days ahead)" error={err("maxDaysAhead")}>
            <Input id="bp-ahead" type="number" min={1} max={90} value={v.maxDaysAhead} onChange={(e) => setV({ ...v, maxDaysAhead: Number(e.target.value) })} />
          </FormField>
          <FormField id="bp-buffer" label="Gap between (minutes)" error={err("bufferMinutes")}>
            <Input id="bp-buffer" type="number" min={0} max={120} step={5} value={v.bufferMinutes} onChange={(e) => setV({ ...v, bufferMinutes: Number(e.target.value) })} />
          </FormField>
        </div>
        <div className="grid grid-cols-1 gap-3">
          <CheckboxField id="bp-auto" label={`Confirm ${noun} automatically`} hint="When off, they arrive as Scheduled for your team to confirm." checked={v.autoConfirm} onChange={(c) => setV({ ...v, autoConfirm: c })} />
          <CheckboxField id="bp-phone" label="Ask for a phone number (required)" checked={v.requirePhone} onChange={(c) => setV({ ...v, requirePhone: c })} />
        </div>
        <FormField id="bp-note" label="Note on the confirmation" hint="Shown after booking and in the email, e.g. parking or what to bring." error={err("confirmationNote")}>
          <Textarea id="bp-note" rows={2} maxLength={500} value={v.confirmationNote} onChange={(e) => setV({ ...v, confirmationNote: e.target.value })} />
        </FormField>
      </SettingsSection>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || !dirty} data-bp-save>{pending ? "Saving…" : "Save booking page"}</Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}
