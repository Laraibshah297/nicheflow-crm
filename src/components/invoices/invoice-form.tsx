"use client";

import { Loader2, Plus, X } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { EntityPicker } from "@/components/crm/entity-picker";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/format";
import { invoiceTotals, lineCents } from "@/lib/invoices";
import { addDaysIso, todayIn } from "@/lib/time";
import { cn } from "@/lib/utils";
import { entityDealsAction } from "@/server/actions/deal.actions";
import { createInvoiceAction, updateInvoiceAction } from "@/server/actions/invoice.actions";
import type { InvoiceView } from "@/server/services/invoice.service";

type Line = { key: number; description: string; quantity: string; unitPrice: string };
export type InvoicePrefill = { kind: "INVOICE" | "QUOTE"; entityId?: string; entityName?: string; dealId?: string };

let seq = 0;
const blank = (): Line => ({ key: ++seq, description: "", quantity: "1", unitPrice: "" });
const num = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? 0 : Number(s));

export function InvoiceForm({ initial, prefill, onSaved, onCancel }: { initial?: InvoiceView; prefill?: InvoicePrefill; onSaved: (id: string) => void; onCancel: () => void }) {
  const { t, workspace } = useNiche();
  const kind = initial?.kind ?? prefill?.kind ?? "INVOICE";
  const today = todayIn(workspace.timezone);
  const currency = initial?.currency ?? workspace.currency;
  const [entityId, setEntityId] = useState(initial?.entity.id ?? prefill?.entityId ?? "");
  const [entityName, setEntityName] = useState(initial?.entity.name ?? prefill?.entityName ?? "");
  const [dealId, setDealId] = useState(initial?.deal?.id ?? prefill?.dealId ?? "");
  const [deals, setDeals] = useState<{ id: string; title: string }[]>(initial?.deal ? [initial.deal] : []);
  const [issuedAt, setIssuedAt] = useState(initial?.issuedAt ?? today);
  const [dueAt, setDueAt] = useState(initial ? (initial.dueAt ?? "") : addDaysIso(today, kind === "QUOTE" ? 30 : 14));
  const [taxRate, setTaxRate] = useState(String(initial?.taxRate ?? 0));
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(
    initial?.lineItems.length
      ? initial.lineItems.map((l) => ({ key: ++seq, description: l.description, quantity: String(l.quantity), unitPrice: l.unitPrice.toFixed(2) }))
      : [blank()],
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!entityId) return setDeals([]);
    let live = true;
    entityDealsAction(workspace.slug, entityId).then((res) => {
      if (live && res.ok) setDeals(res.data);
    });
    return () => { live = false; };
  }, [entityId, workspace.slug]);

  const parsed = lines.map((l) => ({ quantity: num(l.quantity), unitPrice: num(l.unitPrice) }));
  const totals = invoiceTotals(parsed, num(taxRate));
  const fmt = (n: number) => formatMoney(n, { currency, timezone: workspace.timezone }, 2);
  const patch = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setFormError(null);
    const input = {
      kind,
      entityId,
      dealId,
      issuedAt,
      dueAt,
      taxRate,
      notes,
      lineItems: lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice })),
    };
    startTransition(async () => {
      const res = initial ? await updateInvoiceAction(workspace.slug, initial.id, input) : await createInvoiceAction(workspace.slug, input);
      if (!res.ok) {
        setErrors(Object.fromEntries(Object.entries(res.fieldErrors ?? {}).map(([k, m]) => [k, m?.[0]])));
        return setFormError(res.error);
      }
      onSaved(res.data.id);
    });
  }

  const lineErr = (i: number, f: string) => errors[`lineItems.${i}.${f}`];

  return (
    <form onSubmit={submit} className="grid gap-5 p-5" noValidate>
      <FormField id="inv-entity" label={t("entity.singular")} error={errors.entityId}>
        <EntityPicker
          id="inv-entity"
          value={entityId}
          label={entityName}
          invalid={!!errors.entityId}
          onChange={(id, name) => { setEntityId(id); setEntityName(name); setDealId(""); }}
        />
      </FormField>
      {entityId && deals.length > 0 && (
        <FormField id="inv-deal" label={`${t("deal.singular")} (optional)`} error={errors.dealId}>
          <NativeSelect id="inv-deal" value={dealId} onChange={(e) => setDealId(e.target.value)}>
            <option value="">None</option>
            {deals.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </NativeSelect>
        </FormField>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <FormField id="inv-issued" label="Issued" error={errors.issuedAt}>
          <Input id="inv-issued" type="date" value={issuedAt} onChange={(e) => setIssuedAt(e.target.value)} />
        </FormField>
        <FormField id="inv-due" label={kind === "QUOTE" ? "Valid until" : "Due"} error={errors.dueAt}>
          <Input id="inv-due" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} aria-invalid={!!errors.dueAt} />
        </FormField>
        <FormField id="inv-tax" label="Tax %" error={errors.taxRate}>
          <Input id="inv-tax" type="number" inputMode="decimal" min={0} max={100} step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} />
        </FormField>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Line items</legend>
        <div className="hidden grid-cols-[1fr_5rem_7rem_6rem_2rem] gap-2 text-xs text-muted-foreground sm:grid" aria-hidden>
          <span>Description</span><span className="text-right">Qty</span><span className="text-right">Unit price</span><span className="text-right">Amount</span><span />
        </div>
        {lines.map((l, i) => (
          <div key={l.key} className="grid grid-cols-[1fr_auto] gap-2 rounded-md border p-2 sm:grid-cols-[1fr_5rem_7rem_6rem_2rem] sm:border-0 sm:p-0" data-line={i}>
            <Input
              aria-label={`Line ${i + 1} description`}
              value={l.description}
              onChange={(e) => patch(l.key, { description: e.target.value })}
              aria-invalid={!!lineErr(i, "description")}
              placeholder="Description"
              className="col-span-2 sm:col-span-1"
            />
            <Input aria-label={`Line ${i + 1} quantity`} type="number" inputMode="decimal" min={0} step="any" value={l.quantity} onChange={(e) => patch(l.key, { quantity: e.target.value })} aria-invalid={!!lineErr(i, "quantity")} className="text-right" />
            <Input aria-label={`Line ${i + 1} unit price`} type="number" inputMode="decimal" min={0} step="0.01" value={l.unitPrice} onChange={(e) => patch(l.key, { unitPrice: e.target.value })} aria-invalid={!!lineErr(i, "unitPrice")} placeholder="0.00" className="text-right" />
            <span className="self-center text-right text-sm tabular-nums">{fmt(lineCents(parsed[i]) / 100)}</span>
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
              <X />
            </Button>
            {(lineErr(i, "description") || lineErr(i, "quantity") || lineErr(i, "unitPrice")) && (
              <p role="alert" className="col-span-full text-xs text-destructive">{lineErr(i, "description") ?? lineErr(i, "quantity") ?? lineErr(i, "unitPrice")}</p>
            )}
          </div>
        ))}
        {errors.lineItems && <p role="alert" className="text-xs text-destructive">{errors.lineItems}</p>}
        <div>
          <Button type="button" variant="outline" size="sm" disabled={lines.length >= 100} onClick={() => setLines((ls) => [...ls, blank()])}><Plus /> Add line</Button>
        </div>
      </fieldset>

      <dl className="ml-auto grid w-full max-w-64 grid-cols-2 gap-1 text-sm tabular-nums" aria-live="polite">
        <dt className="text-muted-foreground">Subtotal</dt><dd className="text-right">{fmt(totals.subtotal)}</dd>
        <dt className="text-muted-foreground">Tax ({num(taxRate)}%)</dt><dd className="text-right">{fmt(totals.tax)}</dd>
        <dt className="font-semibold">Total</dt><dd className={cn("text-right font-semibold")}>{fmt(totals.total)}</dd>
      </dl>

      <FormField id="inv-notes" label="Notes" hint="Shown on the printed document" error={errors.notes}>
        <Textarea id="inv-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </FormField>
      {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button disabled={pending}>
          {pending && <Loader2 className="animate-spin" />}
          {initial ? "Save changes" : t.action("new", kind === "QUOTE" ? "quote" : "invoice")}
        </Button>
      </div>
    </form>
  );
}
