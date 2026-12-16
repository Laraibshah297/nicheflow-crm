"use client";

import { useMemo, useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { CURRENCIES } from "@/lib/validation/workspace";
import { updateGeneralSettingsAction } from "@/server/actions/settings.actions";
import type { GeneralSettings } from "@/server/services/settings.service";
import { CheckboxField, SettingsSection, StatusLine, fieldError, useRunner } from "./kit";

export function GeneralForm({ slug, initial }: { slug: string; initial: GeneralSettings }) {
  const { t } = useNiche();
  const [v, setV] = useState(initial);
  const [resources, setResources] = useState(initial.bookingResources.join("\n"));
  const { run, pending, status } = useRunner();
  const zones = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []), []);
  const currencies = CURRENCIES.includes(v.currency as never) ? [...CURRENCIES] : [v.currency, ...CURRENCIES];
  const resourceList = resources.split("\n").map((r) => r.trim()).filter(Boolean);
  const dirty = JSON.stringify({ ...v, bookingResources: resourceList }) !== JSON.stringify(initial);

  return (
    <form
      className="grid gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => updateGeneralSettingsAction(slug, { ...v, bookingResources: resourceList }), { success: "Workspace settings saved." });
      }}
    >
      <SettingsSection title="Workspace" description="Name, time zone and currency used across dashboards, KPIs and money fields.">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="ws-name" label="Workspace name" error={fieldError(status, "name")}>
            <Input id="ws-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} aria-invalid={!!fieldError(status, "name")} />
          </FormField>
          <FormField id="ws-tz" label="Time zone" error={fieldError(status, "timezone")} hint="“Today”, MTD and due dates follow this zone.">
            <Input id="ws-tz" list="tz-list" value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })} aria-invalid={!!fieldError(status, "timezone")} />
            <datalist id="tz-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
          </FormField>
          <FormField id="ws-cur" label="Currency" error={fieldError(status, "currency")} hint="Changing it relabels amounts; values are not converted.">
            <NativeSelect id="ws-cur" value={v.currency} onChange={(e) => setV({ ...v, currency: e.target.value })}>
              {currencies.map((c) => <option key={c}>{c}</option>)}
            </NativeSelect>
          </FormField>
        </div>
      </SettingsSection>
      <SettingsSection title="Record visibility" description="Owners, admins and managers always see everything.">
        <CheckboxField
          id="ws-staff-all"
          label="Staff can see all records"
          hint="When off, staff only see records and deals they own."
          checked={v.staffSeesAllRecords}
          onChange={(c) => setV({ ...v, staffSeesAllRecords: c })}
        />
      </SettingsSection>
      <SettingsSection
        title={`${t("booking.singular")} resources`}
        description={`Chairs, bays, rooms or people that ${t("booking.plural", { case: "lower" })} are made for. Two active ${t("booking.plural", { case: "lower" })} can't use the same resource at the same time.`}
      >
        <FormField id="ws-resources" label="One per line" error={fieldError(status, "bookingResources")} hint="Renaming one here doesn't change existing bookings.">
          <Textarea id="ws-resources" rows={5} value={resources} onChange={(e) => setResources(e.target.value)} className="max-w-md font-mono text-sm" />
        </FormField>
      </SettingsSection>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || !dirty}>{pending ? "Saving…" : "Save changes"}</Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}
