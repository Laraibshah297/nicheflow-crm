"use client";

import { useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { leadTime, REMINDER_HOURS, type BookingRemindersConfig } from "@/lib/booking-reminders";
import { saveBookingRemindersAction } from "@/server/actions/public-booking.actions";
import { CheckboxField, SettingsSection, StatusLine, fieldError, useRunner } from "./kit";

/** Settings → Booking page → Client reminders. Applies to every booking, not only online ones. */
export function BookingRemindersForm({ slug, initial }: { slug: string; initial: BookingRemindersConfig }) {
  const { t } = useNiche();
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const { run, pending, status } = useRunner();
  const noun = t("booking.singular", { case: "lower" });
  const nouns = t("booking.plural", { case: "lower" });
  const hours = (REMINDER_HOURS as readonly number[]).includes(v.hoursBefore) ? [...REMINDER_HOURS] : [...REMINDER_HOURS, v.hoursBefore].sort((a, b) => a - b);

  return (
    <form
      noValidate
      data-reminders-form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveBookingRemindersAction(slug, v), { success: v.enabled ? "Saved. Reminders are on." : "Saved. Reminders are off.", onOk: () => setSaved(JSON.stringify(v)) });
      }}
    >
      <SettingsSection
        title="Client reminders"
        description={`Email clients before every scheduled or confirmed ${noun} — booked online or by your team — when their record has an email. The email has a link to confirm, cancel or add it to their calendar. Each reminder also fires the appointment.reminder_due webhook, for WhatsApp or SMS through n8n.`}
      >
        <CheckboxField id="rm-enabled" label={`Send reminders for ${nouns}`} checked={v.enabled} onChange={(c) => setV({ ...v, enabled: c })} />
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
          <FormField id="rm-hours" label="Send it" error={fieldError(status, "hoursBefore")}>
            <NativeSelect id="rm-hours" value={v.hoursBefore} onChange={(e) => setV({ ...v, hoursBefore: Number(e.target.value) })}>
              {hours.map((h) => <option key={h} value={h}>{leadTime(h)} before</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="rm-note" label="Extra line (optional)" hint="E.g. “Reply to this email to reschedule.”" error={fieldError(status, "note")}>
            <Textarea id="rm-note" rows={2} maxLength={500} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
          </FormField>
        </div>
        <p className="text-xs text-muted-foreground">{`Moving ${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun} sends a fresh reminder for the new time. ${nouns.charAt(0).toUpperCase()}${nouns.slice(1)} made in the last 15 minutes, or booked online inside the reminder window, are skipped.`}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending || JSON.stringify(v) === saved} data-rm-save>{pending ? "Saving…" : "Save reminders"}</Button>
          <StatusLine status={status} />
        </div>
      </SettingsSection>
    </form>
  );
}
