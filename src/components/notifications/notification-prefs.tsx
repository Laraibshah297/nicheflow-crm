"use client";

import { Button } from "@/components/ui/button";
import { CheckboxField, SettingsSection, StatusLine, useRunner } from "@/components/settings/kit";
import { useState } from "react";
import type { NotificationType } from "@/lib/notifications";
import { markNotificationsReadAction, updateNotificationPrefsAction } from "@/server/actions/notification.actions";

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

export function MarkAllReadButton({ slug }: { slug: string }) {
  const { run, pending } = useRunner();
  return (
    <Button type="button" variant="outline" disabled={pending} onClick={() => void run(() => markNotificationsReadAction(slug))}>
      Mark all read
    </Button>
  );
}
