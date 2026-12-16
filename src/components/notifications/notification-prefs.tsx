"use client";

import { Button } from "@/components/ui/button";
import { CheckboxField, SettingsSection, StatusLine, useRunner } from "@/components/settings/kit";
import { useState } from "react";
import { DIGEST_HOUR, type DigestFrequency, type NotificationType } from "@/lib/notifications";
import { markNotificationsReadAction, sendDigestNowAction, updateNotificationPrefsAction } from "@/server/actions/notification.actions";

/** Personal email preferences (every role). In-app notifications are always on. */
export function NotificationPrefsForm({ slug, email, options, initial }: { slug: string; email: string; options: Array<{ type: NotificationType; label: string }>; initial: Record<NotificationType, boolean> }) {
  const [prefs, setPrefs] = useState(initial);
  const { run, pending, status } = useRunner();
  const dirty = options.some((o) => prefs[o.type] !== initial[o.type]);
  return (
    <SettingsSection title="Email me when…" description={<>Emails go to <span className="font-medium text-foreground">{email}</span>. You always see notifications here and in the bell.</>}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => updateNotificationPrefsAction(slug, { email: prefs }), { success: "Email preferences saved." });
        }}
        data-notification-prefs
      >
        {options.map((o) => (
          <CheckboxField key={o.type} id={`pref-${o.type}`} label={o.label} checked={prefs[o.type]} onChange={(v) => setPrefs((p) => ({ ...p, [o.type]: v }))} />
        ))}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" disabled={pending || !dirty}>Save preferences</Button>
          <StatusLine status={status} />
        </div>
      </form>
    </SettingsSection>
  );
}

const DIGEST_OPTIONS: Array<[DigestFrequency, string, string]> = [
  ["daily", "Daily", `Every morning at ${DIGEST_HOUR}:00 workspace time`],
  ["weekly", "Weekly", `Mondays at ${DIGEST_HOUR}:00, covering the week ahead`],
  ["off", "Off", "No digest emails"],
];

/**
 * Digest email (docs/02 §6f): overdue and upcoming tasks, today's/this week's bookings and, for
 * managers and above, what happened in the workspace. Empty digests aren't sent.
 */
export function DigestPrefsForm({ slug, initial, timezone, managerView }: { slug: string; initial: DigestFrequency; timezone: string; managerView: boolean }) {
  const [freq, setFreq] = useState(initial);
  // One runner: the status line always shows the latest result (saved / sent / error).
  const { run, pending, status } = useRunner();
  return (
    <SettingsSection
      title="Digest email"
      description={<>A short summary of your overdue and upcoming {managerView ? "work and what happened in the workspace" : "work"}. Times are in {timezone}. Nothing is sent on days with nothing to report.</>}
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => updateNotificationPrefsAction(slug, { digest: freq }), { success: "Digest preference saved." });
        }}
        data-digest-prefs
      >
        <fieldset className="grid gap-2">
          <legend className="sr-only">How often</legend>
          {DIGEST_OPTIONS.map(([v, label, hint]) => (
            <label key={v} className="flex items-start gap-2 text-sm">
              <input type="radio" name="digest" value={v} checked={freq === v} onChange={() => setFreq(v)} className="mt-1 accent-[var(--primary)]" />
              <span><span className="font-medium">{label}</span> <span className="text-muted-foreground">— {hint}</span></span>
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" disabled={pending || freq === initial}>Save</Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void run(() => sendDigestNowAction(slug), { success: (d) => `Sent your ${d.frequency} digest to ${d.to}.`, refresh: false })}
            data-digest-send-now
          >
            Email me one now
          </Button>
          <StatusLine status={status} />
        </div>
      </form>
    </SettingsSection>
  );
}

export function MarkAllReadButton({ slug }: { slug: string }) {
  const { run, pending } = useRunner();
  return (
    <Button type="button" variant="outline" disabled={pending} onClick={() => void run(() => markNotificationsReadAction(slug))}>
      Mark all read
    </Button>
  );
}
