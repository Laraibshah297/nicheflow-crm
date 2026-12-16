"use client";

import { Eye, EyeOff, Pencil, Plus, RefreshCw, Send, Webhook } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { EVENT_DESCRIPTIONS } from "@/lib/webhook-events";
import {
  createWebhookAction,
  deleteWebhookAction,
  redeliverWebhookAction,
  revealWebhookSecretAction,
  rotateWebhookSecretAction,
  sendTestWebhookAction,
  setWebhookEnabledAction,
  updateWebhookAction,
} from "@/server/actions/webhook.actions";
import type { WebhookEndpointView } from "@/server/services/webhook.service";
import { CheckboxField, ConfirmButton, CopyButton, SettingsSection, StatusLine, Switch, fieldError, useRunner } from "./kit";

type Draft = { id?: string; url: string; description: string; events: string[]; enabled: boolean };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

const VERIFY_SNIPPET = `// n8n Code node — enable "Raw body" on the Webhook node for exact bytes
const crypto = require('crypto');
const ts  = $json.headers['x-nicheflow-timestamp'];
const sig = $json.headers['x-nicheflow-signature'];          // "v1=<hex>"
const raw = $json.body;                                       // raw request body (string)
const expected = 'v1=' + crypto.createHmac('sha256', $env.NICHEFLOW_SECRET)
  .update(\`\${ts}.\${raw}\`).digest('hex');
if (Math.abs(Date.now() / 1000 - Number(ts)) > 300 ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
  throw new Error('Bad signature');
}
return $input.all();`;

function EndpointForm({ slug, draft: initial, catalogue, onDone, onCreated }: { slug: string; draft: Draft; catalogue: string[]; onDone: () => void; onCreated: (secret: string, url: string) => void }) {
  const [d, setD] = useState(initial);
  const { run, pending, status } = useRunner();
  const all = d.events.includes("*");
  const toggle = (e: string, on: boolean) => setD((x) => ({ ...x, events: on ? [...x.events.filter((y) => y !== "*"), e] : x.events.filter((y) => y !== e) }));
  return (
    <form
      className="grid gap-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const input = { url: d.url, description: d.description, events: d.events, enabled: d.enabled };
        if (d.id) run(() => updateWebhookAction(slug, d.id as string, input), { success: "Endpoint saved.", onOk: onDone });
        else
          run(() => createWebhookAction(slug, input), {
            success: "Endpoint created.",
            onOk: (r) => {
              onCreated(r.secret, d.url);
              onDone();
            },
          });
      }}
    >
      <FormField id="wh-url" label="Endpoint URL" hint="HTTPS. Private and local network addresses are refused." error={fieldError(status, "url") ?? (status?.tone === "error" && /url|https|address|credentials/i.test(status.text) ? status.text : undefined)}>
        <Input id="wh-url" type="url" inputMode="url" placeholder="https://your-n8n.example.com/webhook/nicheflow" value={d.url} onChange={(e) => setD({ ...d, url: e.target.value })} autoFocus />
      </FormField>
      <FormField id="wh-desc" label="Description (optional)">
        <Input id="wh-desc" value={d.description} placeholder="n8n → WhatsApp reminders" onChange={(e) => setD({ ...d, description: e.target.value })} />
      </FormField>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Events</legend>
        <CheckboxField id="wh-ev-all" label="All events" hint="Including future ones and custom automation events." checked={all} onChange={(on) => setD({ ...d, events: on ? ["*"] : [] })} />
        <div className={cn("grid gap-2 sm:grid-cols-2", all && "opacity-50")}>
          {catalogue.map((e) => (
            <CheckboxField key={e} id={`wh-ev-${e}`} label={e} hint={EVENT_DESCRIPTIONS[e as keyof typeof EVENT_DESCRIPTIONS] ?? "Custom event from an automation"} disabled={all} checked={all || d.events.includes(e)} onChange={(on) => toggle(e, on)} />
          ))}
        </div>
        {fieldError(status, "events") && <p className="text-xs text-destructive" role="alert">{fieldError(status, "events")}</p>}
      </fieldset>
      <CheckboxField id="wh-enabled" label="Enabled" checked={d.enabled} onChange={(v) => setD({ ...d, enabled: v })} />
      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <Button type="submit" disabled={pending || !d.url.trim() || d.events.length === 0}>{pending ? "Saving…" : d.id ? "Save endpoint" : "Create endpoint"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}

function DeliveryStatus({ status, attempt }: { status: string; attempt: number }) {
  if (status === "SUCCEEDED") return <Badge className="bg-emerald-600 text-white dark:bg-emerald-500 dark:text-black">✓ Delivered</Badge>;
  if (status === "FAILED") return <Badge variant="secondary" className="text-destructive">✕ Failed</Badge>;
  return <Badge variant="outline">{attempt ? `↻ Retrying (${attempt})` : "… Queued"}</Badge>;
}

function EndpointCard({ slug, e, catalogue, onEdit }: { slug: string; e: WebhookEndpointView; catalogue: string[]; onEdit: () => void }) {
  const { run, pending, status } = useRunner();
  const test = useRunner();
  const events = e.events.includes("*") ? catalogue : e.events;
  const [testEvent, setTestEvent] = useState(events[0] ?? "stage.changed");
  const [result, setResult] = useState<{ ok: boolean; status: number | null; durationMs: number; body: string; error: string | null } | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const autoDisabled = !e.enabled && e.disabledReason;

  return (
    <article className="grid grid-cols-1 gap-4 rounded-xl border bg-card p-4 sm:p-5" aria-labelledby={`wh-${e.id}`} data-endpoint={e.url}>
      <header className="flex flex-wrap items-start gap-3">
        <Webhook className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="grid min-w-0 flex-1 gap-1">
          <h3 id={`wh-${e.id}`} className="truncate font-mono text-sm font-medium" title={e.url}>{e.url}</h3>
          <p className="text-xs text-muted-foreground">
            {e.description ? `${e.description} · ` : ""}Last success {when(e.lastSuccessAt)}
            {e.failureCount > 0 && ` · ${e.failureCount} consecutive failure${e.failureCount === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={e.enabled ? "lime" : "secondary"}>{e.enabled ? "Active" : autoDisabled ? "Auto-disabled" : "Paused"}</Badge>
          <Switch checked={e.enabled} label={`${e.enabled ? "Pause" : "Enable"} ${e.url}`} disabled={pending} onChange={(v) => run(() => setWebhookEnabledAction(slug, e.id, v), { success: v ? "Endpoint enabled." : "Endpoint paused." })} />
        </div>
      </header>
      {autoDisabled && <p className="rounded-md border border-destructive/40 p-2 text-xs text-destructive" role="note">{e.disabledReason} Fix the receiver, then switch it back on.</p>}

      <ul className="flex flex-wrap gap-1.5" aria-label="Subscribed events">
        {e.events.map((ev) => <li key={ev}><Badge variant="outline" className="font-mono text-[11px]">{ev === "*" ? "all events" : ev}</Badge></li>)}
      </ul>

      <div className="grid gap-2 rounded-lg border p-3">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            setResult(null);
            test.run(() => sendTestWebhookAction(slug, { endpointId: e.id, event: testEvent }), { onOk: setResult, success: "" });
          }}
        >
          <label htmlFor={`test-ev-${e.id}`} className="text-sm font-medium">Send a test</label>
          <NativeSelect id={`test-ev-${e.id}`} className="h-8 w-auto" value={testEvent} onChange={(ev) => setTestEvent(ev.target.value)}>
            {events.map((x) => <option key={x}>{x}</option>)}
          </NativeSelect>
          <Button type="submit" size="sm" disabled={test.pending}><Send aria-hidden /> {test.pending ? "Sending…" : "Send test"}</Button>
        </form>
        <div role="status" aria-live="polite" className="text-sm" data-testid="test-result">
          {result && (
            <p className={result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}>
              {result.ok ? "✓" : "✕"} {result.status ? `HTTP ${result.status}` : result.error} · {result.durationMs} ms
              {result.body && <span className="ml-2 font-mono text-xs text-muted-foreground">“{result.body.slice(0, 120)}”</span>}
            </p>
          )}
          {test.status?.tone === "error" && <p className="text-destructive">{test.status.text}</p>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Signing secret</span>
        {secret ? (
          <>
            <code className="rounded bg-secondary px-2 py-1 text-xs" data-testid="secret">{secret}</code>
            <CopyButton text={secret} />
            <Button type="button" size="sm" variant="ghost" onClick={() => setSecret(null)}><EyeOff aria-hidden /> Hide</Button>
          </>
        ) : (
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => revealWebhookSecretAction(slug, e.id), { onOk: setSecret, refresh: false })}>
            <Eye aria-hidden /> Reveal
          </Button>
        )}
        <ConfirmButton
          label={<><RefreshCw aria-hidden /> Rotate</>}
          confirmLabel="Rotate secret"
          disabled={pending}
          onConfirm={() => run(() => rotateWebhookSecretAction(slug, e.id), { success: "New secret generated — update your receiver.", onOk: setSecret, refresh: false })}
        />
        <span className="ml-auto flex items-center gap-1">
          <Button type="button" size="sm" variant="ghost" onClick={onEdit}><Pencil aria-hidden /> Edit</Button>
          <ConfirmButton label="Delete" confirmLabel="Delete endpoint" disabled={pending} onConfirm={() => run(() => deleteWebhookAction(slug, e.id), { success: "Endpoint deleted." })} />
        </span>
      </div>
      <StatusLine status={status} className="text-xs empty:hidden" />

      <details className="text-sm" open={e.deliveries.length > 0}>
        <summary className="cursor-pointer text-muted-foreground">Recent deliveries ({e.deliveries.length})</summary>
        {e.deliveries.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">Nothing sent yet. Events appear here within seconds of happening.</p>
        ) : (
          <div className="relative mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] text-xs">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1.5 font-medium">When</th>
                  <th className="py-1.5 font-medium">Event</th>
                  <th className="py-1.5 font-medium">Status</th>
                  <th className="py-1.5 font-medium">Response</th>
                  <th className="py-1.5 text-right font-medium">Time</th>
                  <th className="py-1.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {e.deliveries.map((d) => (
                  <tr key={d.id} className="border-t align-top" data-delivery={d.event}>
                    <td className="py-1.5 pr-2 whitespace-nowrap">{when(d.createdAt)}</td>
                    <td className="py-1.5 pr-2 font-mono">{d.event}</td>
                    <td className="py-1.5 pr-2">
                      <DeliveryStatus status={d.status} attempt={d.attempt} />
                      {d.status === "PENDING" && d.attempt > 0 && <p className="mt-0.5 text-muted-foreground">next {when(d.nextAttemptAt)}</p>}
                    </td>
                    <td className="max-w-56 py-1.5 pr-2">
                      {d.responseStatus && <span className="font-mono">{d.responseStatus}</span>}
                      {d.responseBody && <span className="ml-1 block truncate text-muted-foreground" title={d.responseBody}>{d.responseBody}</span>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{d.durationMs !== null ? `${d.durationMs} ms` : "—"}</td>
                    <td className="py-1.5 text-right">
                      {d.status !== "PENDING" && (
                        <Button type="button" size="sm" variant="ghost" className="h-7" disabled={pending || !e.enabled} onClick={() => run(() => redeliverWebhookAction(slug, d.id), { success: "Queued for redelivery." })}>
                          Redeliver
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </article>
  );
}

export function WebhookSettings({ slug, endpoints, catalogue }: { slug: string; endpoints: WebhookEndpointView[]; catalogue: string[] }) {
  const [sheet, setSheet] = useState<Draft | null>(null);
  const [created, setCreated] = useState<{ secret: string; url: string } | null>(null);
  const empty: Draft = { url: "", description: "", events: ["stage.changed"], enabled: true };

  return (
    <div className="grid gap-6">
      <SettingsSection
        title="Webhooks"
        description="NicheFlow POSTs a signed JSON event to your URL when things happen — perfect for n8n, Zapier or Make. Failed deliveries are retried at 1 m, 5 m, 30 m, 2 h and 12 h; 20 failures in a row pause the endpoint."
        actions={<Button type="button" onClick={() => setSheet(empty)} disabled={endpoints.length >= 10}><Plus aria-hidden /> Add endpoint</Button>}
      >
        {created && (
          <div className="grid gap-2 rounded-lg border border-primary/40 bg-accent/30 p-3" role="alert" data-testid="new-secret">
            <p className="text-sm font-medium">Copy the signing secret for {created.url} now — you can reveal it again later, but keep it out of shared docs.</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-background px-2 py-1 text-xs">{created.secret}</code>
              <CopyButton text={created.secret} />
              <Button type="button" variant="ghost" size="sm" onClick={() => setCreated(null)}>Done</Button>
            </div>
          </div>
        )}
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">How to verify signatures</summary>
          <div className="mt-2 grid gap-2 text-xs">
            <p>
              Each request carries <code>X-NicheFlow-Event</code>, <code>X-NicheFlow-Delivery</code> (dedupe on it), <code>X-NicheFlow-Timestamp</code> and{" "}
              <code>X-NicheFlow-Signature: v1=&lt;hex HMAC-SHA256 of “timestamp.rawBody”&gt;</code>. Reject timestamps older than 5 minutes.
            </p>
            <pre className="relative overflow-x-auto rounded-md bg-secondary p-3 font-mono text-[11px] leading-relaxed">{VERIFY_SNIPPET}</pre>
          </div>
        </details>
      </SettingsSection>

      {endpoints.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No endpoints yet. Add one to start sending events.</p>
      ) : (
        endpoints.map((e) => (
          <EndpointCard key={e.id} slug={slug} e={e} catalogue={catalogue} onEdit={() => setSheet({ id: e.id, url: e.url, description: e.description ?? "", events: e.events, enabled: e.enabled })} />
        ))
      )}

      <Sheet open={sheet !== null} onClose={() => setSheet(null)} title={sheet?.id ? "Edit endpoint" : "Add webhook endpoint"} description="Choose where events go and which ones to send.">
        {sheet && <EndpointForm key={sheet.id ?? "new"} slug={slug} draft={sheet} catalogue={catalogue} onDone={() => setSheet(null)} onCreated={(secret, url) => setCreated({ secret, url })} />}
      </Sheet>
    </div>
  );
}
