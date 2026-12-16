"use client";

import { KeyRound, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { createApiKeyAction, revokeApiKeyAction } from "@/server/actions/api-key.actions";
import type { ApiKeyService } from "@/server/services/api-key.service";
import { ConfirmButton, CopyButton, fieldError, SettingsSection, StatusLine, useRunner } from "./kit";

type Key = Awaited<ReturnType<typeof ApiKeyService.list>>[number];
const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "Never");

export function ApiKeySettings({ slug, keys, max, baseUrl }: { slug: string; keys: Key[]; max: number; baseUrl: string }) {
  const { run, pending, status } = useRunner();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null);

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => createApiKeyAction(slug, { name }), {
      onOk: (k) => { setCreated({ name: k.name, key: k.key }); setName(""); },
    });
  };

  return (
    <div className="grid grid-cols-1 gap-6">
      <SettingsSection
        title="API keys"
        description={<>Keys call the REST API at <code className="rounded bg-secondary px-1 text-xs">{baseUrl}/api/v1</code> as the member who created them, with that member&apos;s current role. Removing the member disables their keys.</>}
      >
        {created && (
          <div role="alert" className="grid gap-2 rounded-lg border border-primary/50 bg-primary/5 p-4">
            <p className="text-sm font-medium">Copy “{created.name}” now. You won&apos;t see it again.</p>
            <div className="flex flex-wrap items-center gap-2">
              <code data-api-key className="min-w-0 flex-1 break-all rounded bg-secondary px-2 py-1.5 text-xs">{created.key}</code>
              <CopyButton text={created.key} label="Copy key" />
            </div>
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setCreated(null)}>I&apos;ve stored it</Button>
          </div>
        )}
        <form onSubmit={create} className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <FormField id="api-key-name" label="Key name" error={fieldError(status, "name")} hint="e.g. Zapier, website booking form">
              <Input id="api-key-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </FormField>
          </div>
          <Button disabled={pending || !name.trim() || keys.length >= max} className="mb-6"><Plus /> Create key</Button>
        </form>
        <StatusLine status={status} />
        {keys.length ? (
          <div className="relative overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[36rem] text-sm">
              <caption className="sr-only">Active API keys</caption>
              <thead className="bg-secondary/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Name</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Key</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Acts as</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Last used</th>
                  <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {keys.map((k) => (
                  <tr key={k.id} data-key={k.name}>
                    <td className="px-3 py-2 font-medium">{k.name}</td>
                    <td className="px-3 py-2"><code className="text-xs">{k.prefix}…</code></td>
                    <td className="px-3 py-2 text-muted-foreground">{k.actsAs ?? "—"}</td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">{when(k.lastUsedAt)}</td>
                    <td className="px-3 py-2 text-right">
                      <ConfirmButton label="Revoke" confirmLabel="Revoke key" ariaLabel={`Revoke ${k.name}`} disabled={pending} onConfirm={() => run(() => revokeApiKeyAction(slug, k.id), { success: `Revoked ${k.name}.` })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><KeyRound className="size-4" aria-hidden /> No active keys.</p>
        )}
        <p className="text-xs text-muted-foreground tabular-nums">{keys.length} of {max} keys</p>
      </SettingsSection>

      <SettingsSection title="Quick start" description="Send the key as a Bearer token. Every response is JSON; errors use RFC 7807 problem details.">
        <pre className="relative overflow-x-auto rounded-lg bg-secondary p-3 text-xs"><code>{`curl ${baseUrl}/api/v1/me \\
  -H "Authorization: Bearer nf_live_…"

curl -X POST ${baseUrl}/api/v1/entities \\
  -H "Authorization: Bearer nf_live_…" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Ayesha Khan","phone":"+92 300 1234567"}'`}</code></pre>
        <p className="text-sm text-muted-foreground">Limits: 600 requests a minute per key. <code className="text-xs">Idempotency-Key</code> makes POST retries safe for 24 hours.</p>
      </SettingsSection>
    </div>
  );
}
