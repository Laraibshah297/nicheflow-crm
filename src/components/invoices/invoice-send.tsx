"use client";

import { Check, Link2, Loader2, Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { invoiceShareLinkAction, sendInvoiceAction } from "@/server/actions/invoice.actions";

/** "Email" form inside the invoice drawer: to (defaults to the record's email) + optional message. */
export function SendInvoicePanel({ id, docName, defaultTo, onDone, onCancel }: { id: string; docName: string; defaultTo: string | null; onDone: (to: string) => void; onCancel: () => void }) {
  const { workspace } = useNiche();
  const router = useRouter();
  const [to, setTo] = useState(defaultTo ?? "");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();

  return (
    <form
      className="grid gap-3 rounded-lg border bg-card p-4"
      aria-label={`Email ${docName.toLowerCase()}`}
      data-send-panel
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setFieldError(null);
        start(async () => {
          const r = await sendInvoiceAction(workspace.slug, { id, to, message });
          if (!r.ok) {
            setFieldError(r.fieldErrors?.to?.[0] ?? null);
            if (!r.fieldErrors?.to) setError(r.error);
            return;
          }
          onDone(r.data.to);
          router.refresh();
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-to`}>To</Label>
        <Input id={`${uid}-to`} type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@example.com" required aria-invalid={fieldError ? true : undefined} aria-describedby={fieldError ? `${uid}-to-err` : undefined} autoComplete="off" />
        {fieldError && <p id={`${uid}-to-err`} className="text-sm text-destructive">{fieldError}</p>}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-msg`}>Message <span className="font-normal text-muted-foreground">(optional)</span></Label>
        <Textarea id={`${uid}-msg`} value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={2000} placeholder={`Hi, please find your ${docName.toLowerCase()} below.`} />
      </div>
      <p className="text-xs text-muted-foreground">The email shows the line items and a link to view or print the {docName.toLowerCase()}. Replies come to you.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Mail />} Send</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** Creates (once) and copies the public link; shows it so it can also be copied by hand. */
export function ShareLinkButton({ id }: { id: string }) {
  const { workspace } = useNiche();
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="contents">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await invoiceShareLinkAction(workspace.slug, id);
            if (!r.ok) return setError(r.error);
            setUrl(r.data.url);
            try {
              await navigator.clipboard.writeText(r.data.url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              setCopied(false); // clipboard blocked: the link is shown below
            }
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : copied ? <Check /> : <Link2 />} {copied ? "Link copied" : "Copy link"}
      </Button>
      {(url || error) && (
        <div className="basis-full">
          {url && <Input readOnly value={url} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} data-share-url />}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {url && <p className="mt-1 text-xs text-muted-foreground">Anyone with this link can view this document. If you void it, the page says so; if you delete the record, the link stops working.</p>}
        </div>
      )}
    </div>
  );
}
