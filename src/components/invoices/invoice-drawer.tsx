"use client";

import { Ban, CheckCheck, FileOutput, Loader2, Mail, Pencil, Printer, Send, ThumbsDown, Trash2, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Row, useDrawerUrl } from "@/components/crm/record-panels";
import { useNiche } from "@/components/providers/niche-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { formatDate, formatMoney } from "@/lib/format";
import { canMove, INVOICE_STATUS_LABEL, type InvoiceStatusKey } from "@/lib/invoices";
import { can } from "@/lib/rbac";
import { convertQuoteAction, deleteInvoiceAction, setInvoiceStatusAction } from "@/server/actions/invoice.actions";
import type { InvoiceService, InvoiceView } from "@/server/services/invoice.service";
import { InvoiceForm, type InvoicePrefill } from "./invoice-form";
import { SendInvoicePanel, ShareLinkButton } from "./invoice-send";

export type InvoiceDetail = NonNullable<Awaited<ReturnType<typeof InvoiceService.detail>>>;
export type InvoiceDrawerMode = { kind: "view"; invoice: InvoiceDetail } | { kind: "new"; prefill: InvoicePrefill };

const CLEAR = { open: null, new: null, entity: null, deal: null } as const;

export function InvoiceStatusBadge({ status }: { status: InvoiceStatusKey }) {
  const variant = status === "PAID" || status === "ACCEPTED" ? "lime" : status === "SENT" || status === "OVERDUE" || status === "DECLINED" ? "outline" : "secondary";
  return <Badge variant={variant} className={status === "VOID" ? "line-through" : status === "OVERDUE" || status === "DECLINED" ? "border-destructive text-destructive" : undefined}>{INVOICE_STATUS_LABEL[status]}</Badge>;
}

export function InvoiceDrawer({ mode }: { mode: InvoiceDrawerMode | null }) {
  const { t } = useNiche();
  const nav = useDrawerUrl();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [, startRefresh] = useTransition();
  const inv = mode?.kind === "view" ? mode.invoice : null;
  const close = () => {
    setEditing(false);
    router.push(nav.hrefWith(CLEAR), { scroll: false });
  };
  const docName = (k: "INVOICE" | "QUOTE") => t(k === "QUOTE" ? "quote.singular" : "invoice.singular");

  return (
    <Sheet
      open={mode !== null}
      onClose={close}
      title={mode?.kind === "new" ? `New ${docName(mode.prefill.kind).toLowerCase()}` : inv ? (editing ? `Edit ${inv.number}` : `${docName(inv.kind)} ${inv.number}`) : ""}
      description={inv && !editing ? <InvoiceStatusBadge status={inv.status} /> : undefined}
      className="sm:max-w-2xl"
    >
      {mode?.kind === "new" && (
        <InvoiceForm
          key={`${mode.prefill.kind}-${mode.prefill.entityId}-${mode.prefill.dealId}`}
          prefill={mode.prefill}
          onCancel={close}
          onSaved={(id) => router.push(nav.hrefWith({ ...CLEAR, open: id }), { scroll: false })}
        />
      )}
      {inv && editing && (
        <InvoiceForm initial={inv} onCancel={() => setEditing(false)} onSaved={() => startRefresh(() => { router.refresh(); setEditing(false); })} />
      )}
      {inv && !editing && <InvoiceDetails key={inv.id} invoice={inv} onEdit={() => setEditing(true)} onDeleted={close} />}
    </Sheet>
  );
}

function InvoiceDetails({ invoice: inv, onEdit, onDeleted }: { invoice: InvoiceDetail; onEdit: () => void; onDeleted: () => void }) {
  const { t, workspace, role } = useNiche();
  const router = useRouter();
  const nav = useDrawerUrl();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const w = `/w/${workspace.slug}`;
  const fmt = (n: number) => formatMoney(n, { currency: inv.currency, timezone: workspace.timezone }, 2);
  const date = (d: string | null) => (d ? formatDate(`${d}T12:00:00Z`, { timezone: "UTC" }) : "—");
  const settle = can(role, "invoices.settle");
  const move = (to: InvoiceStatusKey) => canMove(inv.kind, inv.status, to);
  const docName = t(inv.kind === "QUOTE" ? "quote.singular" : "invoice.singular");

  const run = (key: string, fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) =>
    startTransition(async () => {
      setBusy(key);
      setError(null);
      const res = await fn();
      setBusy(null);
      if (!res.ok) return setError(res.error ?? "Something went wrong.");
      if (after) after();
      else router.refresh();
    });
  const status = (s: InvoiceStatusKey) => run(s, () => setInvoiceStatusAction(workspace.slug, inv.id, s));
  const spin = (key: string) => busy === key && <Loader2 className="animate-spin" />;

  return (
    <div className="grid gap-5 p-5">
      <div className="flex flex-wrap gap-2">
        {inv.status === "DRAFT" && <Button variant="outline" onClick={onEdit}><Pencil /> Edit</Button>}
        {inv.status !== "VOID" && can(role, "records.write") && (
          <Button disabled={pending} aria-expanded={sending} onClick={() => { setSending((v) => !v); setSentTo(null); }}><Mail /> Email</Button>
        )}
        {move("SENT") && <Button variant="outline" disabled={pending} onClick={() => status("SENT")}>{spin("SENT") || <Send />} Mark sent</Button>}
        {move("ACCEPTED") && <Button disabled={pending} onClick={() => status("ACCEPTED")}>{spin("ACCEPTED") || <CheckCheck />} Mark accepted</Button>}
        {move("DECLINED") && <Button variant="outline" disabled={pending} onClick={() => status("DECLINED")}>{spin("DECLINED") || <ThumbsDown />} Mark declined</Button>}
        {move("PAID") && settle && <Button disabled={pending} onClick={() => status("PAID")}>{spin("PAID") || <Wallet />} Mark paid</Button>}
        {inv.kind === "QUOTE" && inv.status === "ACCEPTED" && !inv.convertedTo && (
          <Button
            disabled={pending}
            onClick={() => run("convert", () => convertQuoteAction(workspace.slug, inv.id).then((r) => {
              if (r.ok) router.push(`${w}/invoices?open=${r.data.id}`, { scroll: false });
              return r;
            }), () => undefined)}
          >
            {spin("convert") || <FileOutput />} Convert to {t("invoice.singular", { case: "lower" })}
          </Button>
        )}
        <Button asChild variant="outline"><Link href={`/print/${workspace.slug}/invoices/${inv.id}`} target="_blank"><Printer /> Print</Link></Button>
        {inv.status !== "VOID" && can(role, "records.write") && <ShareLinkButton id={inv.id} />}
        {move("VOID") && settle && <Button variant="ghost" disabled={pending} onClick={() => status("VOID")}>{spin("VOID") || <Ban />} Void</Button>}
      </div>
      {sending && (
        <SendInvoicePanel
          id={inv.id}
          docName={docName}
          defaultTo={inv.entity.email}
          onCancel={() => setSending(false)}
          onDone={(to) => { setSending(false); setSentTo(to); }}
        />
      )}
      {sentTo && <p role="status" className="text-sm text-muted-foreground" data-sent-to>Emailed to {sentTo}.</p>}
      {inv.response && (
        <div className={`rounded-lg border p-3 text-sm ${inv.status === "ACCEPTED" ? "border-primary/40 bg-primary/5" : ""}`} data-client-response>
          <p className="font-medium">
            {inv.status === "DECLINED" ? "Declined" : "Accepted"} by {inv.response.name} on the share page · {formatDate(inv.response.at, workspace, true)}
          </p>
          {inv.response.note && <blockquote className="mt-1 border-l-2 pl-3 text-muted-foreground">{inv.response.note}</blockquote>}
        </div>
      )}

      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Row label={t("entity.singular")} value={<Link className="underline-offset-4 hover:underline" href={`${w}/entities?open=${inv.entity.id}`}>{inv.entity.name}</Link>} />
        {inv.deal && <Row label={t("deal.singular")} value={<Link className="underline-offset-4 hover:underline" href={`${w}/pipeline?pipeline=${inv.deal.pipelineKey}&open=${inv.deal.id}`}>{inv.deal.title}</Link>} />}
        <Row label="Issued" value={date(inv.issuedAt)} />
        <Row label={inv.kind === "QUOTE" ? "Valid until" : "Due"} value={<span className={inv.status === "OVERDUE" ? "text-destructive" : undefined}>{date(inv.dueAt)}</span>} />
        {inv.sentAt && <Row label="Sent" value={formatDate(inv.sentAt, workspace)} />}
        {inv.viewedAt && <Row label="Viewed by client" value={formatDate(inv.viewedAt, workspace, true)} />}
        {inv.paidAt && <Row label="Paid" value={formatDate(inv.paidAt, workspace)} />}
        {inv.sourceQuote && <Row label={`From ${t("quote.singular", { case: "lower" })}`} value={<button type="button" className="underline-offset-4 hover:underline" onClick={() => nav.open(inv.sourceQuote!.id)}>{inv.sourceQuote.number}</button>} />}
        {inv.convertedTo && <Row label={t("invoice.singular")} value={<button type="button" className="underline-offset-4 hover:underline" onClick={() => router.push(`${w}/invoices?open=${inv.convertedTo!.id}`, { scroll: false })}>{inv.convertedTo.number}</button>} />}
      </dl>

      <div className="relative overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[28rem] text-sm">
          <caption className="sr-only">Line items</caption>
          <thead className="bg-secondary/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">Description</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Qty</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Unit price</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y tabular-nums">
            {inv.lineItems.map((l, i) => (
              <tr key={i}>
                <td className="px-3 py-2">{l.description}</td>
                <td className="px-3 py-2 text-right">{l.quantity}</td>
                <td className="px-3 py-2 text-right">{fmt(l.unitPrice)}</td>
                <td className="px-3 py-2 text-right">{fmt(l.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="tabular-nums">
            <tr className="border-t"><th scope="row" colSpan={3} className="px-3 pt-2 text-right font-normal text-muted-foreground">Subtotal</th><td className="px-3 pt-2 text-right">{fmt(inv.subtotal)}</td></tr>
            <tr><th scope="row" colSpan={3} className="px-3 text-right font-normal text-muted-foreground">Tax ({inv.taxRate}%)</th><td className="px-3 text-right">{fmt(inv.tax)}</td></tr>
            <tr><th scope="row" colSpan={3} className="px-3 pb-2 text-right">Total</th><td className="px-3 pb-2 text-right font-semibold" data-total>{fmt(inv.total)}</td></tr>
          </tfoot>
        </table>
      </div>
      {inv.notes && <p className="whitespace-pre-wrap rounded-md border bg-card p-3 text-sm">{inv.notes}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {inv.status === "DRAFT" && can(role, "records.delete") && (
        <div className="flex items-center gap-2 border-t pt-4">
          {confirmDelete ? (
            <>
              <span className="text-sm">Delete draft {inv.number}?</span>
              <Button variant="destructive" size="sm" disabled={pending} onClick={() => run("delete", () => deleteInvoiceAction(workspace.slug, inv.id), onDeleted)}>{spin("delete")} Delete</Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>Keep</Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 /> Delete draft</Button>
          )}
        </div>
      )}
    </div>
  );
}

export type { InvoiceView };
