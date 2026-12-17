"use client";

import { AlertTriangle, CheckCircle2, Download, FileUp, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useRef, useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { csvRow, parseCsv } from "@/lib/csv";
import { BOOKING_RECORD_TARGETS, BOOKING_TARGETS, bookingMappingProblems, bookingTargetLabel, guessBookingMapping, type BookingImportTarget } from "@/lib/booking-import";
import { DEAL_TARGETS, dealMappingProblems, dealTargetLabel, guessDealMapping, type DealImportTarget, type DealTarget } from "@/lib/deal-import";
import {
  CORE_LABELS,
  CORE_TARGETS,
  guessMapping,
  IMPORT_CHUNK,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  mappingProblems,
  type DateFormat,
  type DuplicateMode,
  type ImportField,
  type ImportRowResult,
  type ImportTarget,
} from "@/lib/import";
import { cn } from "@/lib/utils";
import { importBookingsAction, importDealsAction, importEntitiesAction } from "@/server/actions/import.actions";

type Step = "upload" | "map" | "review" | "importing" | "done";
type Counts = { created: number; updated: number; ready: number; update: number; duplicate: number; error: number; newRecords: number };
const ZERO: Counts = { created: 0, updated: 0, ready: 0, update: 0, duplicate: 0, error: 0, newRecords: 0 };
const add = (a: Counts, b: Partial<Counts>): Counts => ({
  created: a.created + (b.created ?? 0), updated: a.updated + (b.updated ?? 0), ready: a.ready + (b.ready ?? 0),
  update: a.update + (b.update ?? 0), duplicate: a.duplicate + (b.duplicate ?? 0), error: a.error + (b.error ?? 0),
  newRecords: a.newRecords + (b.newRecords ?? 0),
});

export type ImportPipeline = { key: string; name: string; isDefault: boolean; stages: Array<{ key: string; name: string; isWon: boolean; isLost: boolean }> };
const RECORD_TARGETS: DealTarget[] = ["record_name", "record_email", "record_phone"];

/** ≤250 rows and ≤~500 KB per request (server actions accept 1 MB bodies). */
function chunk(rows: string[][]): Array<{ rows: string[][]; firstRow: number }> {
  const out: Array<{ rows: string[][]; firstRow: number }> = [];
  let cur: string[][] = [];
  let size = 0;
  let first = 2;
  rows.forEach((r, i) => {
    const s = r.reduce((n, c) => n + c.length + 4, 2);
    if (cur.length && (cur.length >= IMPORT_CHUNK || size + s > 500_000)) {
      out.push({ rows: cur, firstRow: first });
      cur = [];
      size = 0;
      first = i + 2;
    }
    cur.push(r);
    size += s;
  });
  if (cur.length) out.push({ rows: cur, firstRow: first });
  return out;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const today = () => new Date().toISOString().slice(0, 10);

type WizardProps =
  | { kind?: "entity"; slug: string; fields: ImportField[] }
  | { kind: "deal"; slug: string; fields: ImportField[]; pipelines: ImportPipeline[]; initialPipeline: string }
  | { kind: "booking"; slug: string; fields: ImportField[]; resources: string[]; timezone: string };

/**
 * CSV import wizard: upload → match columns → review (dry run) → import. `kind="deal"` imports
 * deals into a chosen pipeline, linking each row to a record (docs/02 §6d); `kind="booking"`
 * imports bookings the same way (docs/02 §6l).
 */
export function ImportWizard(props: WizardProps) {
  const { slug, fields } = props;
  const isDeal = props.kind === "deal";
  const isBooking = props.kind === "booking";
  /** Deals and bookings both link each row to a record, found or created. */
  const linksRecords = isDeal || isBooking;
  const { t } = useNiche();
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const noun = isDeal ? "deal" : isBooking ? "booking" : "entity";
  const plural = t(`${noun}.plural`);
  const lower = t(`${noun}.plural`, { case: "lower" });
  const singularLower = t(`${noun}.singular`, { case: "lower" });
  const words = { deal: t("deal.singular"), entity: t("entity.singular"), booking: t("booking.singular") };
  const pipelines = isDeal ? props.pipelines : [];
  const [pipelineKey, setPipelineKey] = useState(isDeal ? props.initialPipeline : "");
  const [createRecords, setCreateRecords] = useState(true);
  const pipeline = pipelines.find((p) => p.key === pipelineKey);

  const [step, setStep] = useState<Step>("upload");
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<string[]>([]);
  const [mode, setMode] = useState<DuplicateMode>("skip");
  const [dateFormat, setDateFormat] = useState<DateFormat>("ymd");
  const [tag, setTag] = useState(`import-${today()}`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [review, setReview] = useState<{ results: ImportRowResult[]; counts: Counts } | null>(null);
  const [final, setFinal] = useState<{ counts: Counts; results: ImportRowResult[]; failed?: string } | null>(null);
  const [dragging, setDragging] = useState(false);

  const problems = useMemo(
    () =>
      isDeal
        ? dealMappingProblems(mapping as DealImportTarget[], fields, { deal: t("deal.singular"), entity: t("entity.singular") })
        : isBooking
          ? bookingMappingProblems(mapping as BookingImportTarget[], fields, { booking: t("booking.singular"), entity: t("entity.singular") })
          : mappingProblems(mapping as ImportTarget[], fields),
    [mapping, fields, isDeal, isBooking, t],
  );
  const usesDates = mapping.includes("expected_close") || mapping.includes("date") || mapping.some((m) => m.startsWith("custom.") && ["date"].includes(fields.find((f) => `custom.${f.key}` === m)?.type ?? ""));

  async function readFile(file: File) {
    setError(null);
    if (file.size > IMPORT_MAX_BYTES) return setError(`That file is ${(file.size / 1_048_576).toFixed(1)} MB. Files are limited to ${IMPORT_MAX_BYTES / 1_048_576} MB.`);
    const text = await file.text();
    const parsed = parseCsv(text, { maxRows: IMPORT_MAX_ROWS + 1 });
    if (parsed.truncated) return setError(`Files are limited to ${IMPORT_MAX_ROWS.toLocaleString()} rows. Split it and import each part.`);
    const [head, ...data] = parsed.rows;
    if (!head || data.length === 0) return setError("That file has no data rows under the header row.");
    const width = Math.max(head.length, ...data.slice(0, 50).map((r) => r.length));
    const hs = Array.from({ length: Math.min(width, 100) }, (_, i) => head[i]?.trim() || `Column ${i + 1}`);
    setFileName(file.name);
    setHeaders(hs);
    setRows(data.map((r) => hs.map((_, i) => r[i] ?? "")));
    setMapping(
      isDeal
        ? guessDealMapping(hs, fields, { deal: [t("deal.singular"), t("deal.plural")], entity: [t("entity.singular"), t("entity.plural")] })
        : isBooking
          ? guessBookingMapping(hs, fields, { booking: [t("booking.singular"), t("booking.plural")], entity: [t("entity.singular"), t("entity.plural")] })
          : guessMapping(hs, fields, [t("entity.singular"), t("entity.plural")]),
    );
    setReview(null);
    setStep("map");
  }

  async function runAll(dryRun: boolean) {
    const parts = chunk(rows);
    setBusy(true);
    setError(null);
    setProgress({ done: 0, total: rows.length });
    let counts = ZERO;
    const results: ImportRowResult[] = [];
    for (const p of parts) {
      const base = { mapping, rows: p.rows, firstRow: p.firstRow, mode, dateFormat, tag, dryRun };
      const r = await (isDeal
        ? importDealsAction(slug, { ...base, pipelineKey, createRecords })
        : isBooking
          ? importBookingsAction(slug, { ...base, createRecords })
          : importEntitiesAction(slug, base)
      ).catch(() => ({ ok: false as const, error: "The connection failed. Check your network and try again." }));
      if (!r.ok) {
        setBusy(false);
        if (dryRun) {
          setError(r.error);
          return;
        }
        setFinal({ counts, results, failed: `${r.error} Rows from ${p.firstRow} on were not imported.` });
        setStep("done");
        return;
      }
      counts = add(counts, r.data.counts);
      results.push(...r.data.results);
      setProgress((x) => ({ ...x, done: x.done + p.rows.length }));
    }
    setBusy(false);
    if (dryRun) {
      setReview({ results, counts });
      setStep("review");
    } else {
      setFinal({ counts, results });
      setStep("done");
    }
  }

  function problemsCsv(results: ImportRowResult[]) {
    const bad = results.filter((r) => r.status === "error" || r.status === "duplicate");
    let out = csvRow(["Row", "Problem", ...headers]);
    for (const r of bad) out += csvRow([r.row, r.message ?? r.status, ...(rows[r.row - 2] ?? [])]);
    download(`import-problems-${today()}.csv`, out);
  }

  function template() {
    const head = isDeal
      ? ["Title", "Value", "Stage", "Expected close", `${words.entity} name`, `${words.entity} email`, `${words.entity} phone`, "Owner"]
      : isBooking
        ? ["Date", "Start time", "End time", "Title", `${words.entity} name`, `${words.entity} email`, `${words.entity} phone`, "Status", "With", "Resource", "Notes"]
        : ["Name", "Email", "Phone", "Tags"];
    download(`${lower.replace(/\s+/g, "-")}-import-template.csv`, csvRow([...head, ...fields.map((f) => f.label)]));
  }

  const toImport = review ? review.counts.ready + review.counts.update : 0;
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  const progressBar = busy && (
    <div className="grid gap-1.5">
      <div role="progressbar" aria-label={step === "importing" ? "Importing" : "Checking rows"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-2 overflow-hidden rounded-full bg-secondary">
        <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">{progress.done.toLocaleString()} of {progress.total.toLocaleString()} rows</p>
    </div>
  );

  return (
    <div className="grid grid-cols-1 gap-6" data-import-wizard data-step={step}>
      <ol className="flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="Steps">
        {(["upload", "map", "review", "done"] as const).map((s, i) => {
          const idx = ["upload", "map", "review", "importing", "done"].indexOf(step);
          const mine = ["upload", "map", "review", "done"].indexOf(s);
          const current = s === step || (s === "done" && step === "importing");
          return (
            <li key={s} aria-current={current ? "step" : undefined} className={cn("flex items-center gap-2", current ? "font-medium text-foreground" : idx > mine ? "text-muted-foreground" : "text-muted-foreground/60")}>
              <span className={cn("flex size-6 items-center justify-center rounded-full border text-xs", current && "border-primary bg-primary text-primary-foreground")}>{i + 1}</span>
              {["Upload", "Match columns", "Review", "Import"][i]}
            </li>
          );
        })}
      </ol>

      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
        </p>
      )}

      {step === "upload" && (
        <Card>
          <CardHeader>
            <CardTitle>Upload a CSV file</CardTitle>
            <CardDescription>
              One {singularLower} per row, with a header row.{linksRecords && ` Each row names its ${t("entity.singular", { case: "lower" })} by email, phone or name; missing ones can be created.`}{isBooking && ` Dates and times are read as ${props.timezone} time.`} Up to {IMPORT_MAX_ROWS.toLocaleString()} rows or {IMPORT_MAX_BYTES / 1_048_576} MB. Exports from Excel, Google Sheets and other CRMs work; so do files exported from NicheFlow.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <label
              htmlFor={`${uid}-file`}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const f = e.dataTransfer.files[0];
                if (f) void readFile(f);
              }}
              className={cn("flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-10 text-center text-sm transition-colors hover:bg-secondary/50", dragging && "border-primary bg-accent")}
            >
              <FileUp className="size-8 text-muted-foreground" aria-hidden />
              <span className="font-medium">Choose a file or drop it here</span>
              <span className="text-muted-foreground">.csv or .tsv</span>
            </label>
            <input ref={fileRef} id={`${uid}-file`} type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); e.target.value = ""; }} data-import-file />
            <div>
              <Button type="button" variant="outline" onClick={template}><Download /> Download a template</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === "map" && (
        <Card>
          <CardHeader>
            <CardTitle>Match columns</CardTitle>
            <CardDescription>{fileName} · {rows.length.toLocaleString()} {rows.length === 1 ? "row" : "rows"}. We guessed where each column goes; change anything that&apos;s wrong.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            {isDeal && (
              <div className="grid gap-1.5 sm:max-w-sm">
                <Label htmlFor={`${uid}-pipeline`}>Import into</Label>
                <NativeSelect id={`${uid}-pipeline`} value={pipelineKey} onChange={(e) => { setPipelineKey(e.target.value); setReview(null); }} data-import-pipeline>
                  {pipelines.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                </NativeSelect>
                {pipeline && (
                  <p className="text-xs text-muted-foreground" data-import-stages>
                    Stage column values: {pipeline.stages.map((s) => s.name).join(", ")}. Rows without a stage go to {pipeline.stages[0]?.name ?? "the first stage"}.
                  </p>
                )}
              </div>
            )}
            {isBooking && (
              <p className="text-sm text-muted-foreground" data-import-booking-hint>
                Times are read as {props.timezone} time. Without an end time or duration a {singularLower} lasts 30 minutes.
                {props.resources.length > 0 && ` Resources: ${props.resources.join(", ")}.`} Past {lower} are imported as they were; future ones are checked for double bookings.
              </p>
            )}
            <div className="relative overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[36rem] text-sm" data-mapping>
                <caption className="sr-only">Column mapping</caption>
                <thead className="bg-secondary/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Column in your file</th>
                    <th scope="col" className="px-3 py-2 font-medium">Example</th>
                    <th scope="col" className="px-3 py-2 font-medium">Import as</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {headers.map((h, i) => (
                    <tr key={i}>
                      <th scope="row" className="px-3 py-2 text-left font-medium">{h}</th>
                      <td className="max-w-56 truncate px-3 py-2 text-muted-foreground" title={rows.slice(0, 3).map((r) => r[i]).filter(Boolean).join(", ")}>
                        {rows.slice(0, 3).map((r) => r[i]).filter(Boolean).join(", ") || "—"}
                      </td>
                      <td className="px-3 py-2">
                        <NativeSelect
                          aria-label={`Import "${h}" as`}
                          value={mapping[i] ?? ""}
                          onChange={(e) => setMapping((m) => m.map((x, j) => (j === i ? e.target.value : x)))}
                          className="min-w-48"
                          data-map-column={h}
                        >
                          <option value="">Don&apos;t import</option>
                          {isDeal ? (
                            <>
                              <optgroup label={t("deal.singular")}>
                                {DEAL_TARGETS.filter((c) => !RECORD_TARGETS.includes(c)).map((c) => <option key={c} value={c}>{dealTargetLabel(c, words)}</option>)}
                              </optgroup>
                              <optgroup label={t("entity.singular")}>
                                {RECORD_TARGETS.map((c) => <option key={c} value={c}>{dealTargetLabel(c, words)}</option>)}
                              </optgroup>
                            </>
                          ) : isBooking ? (
                            <>
                              <optgroup label={t("booking.singular")}>
                                {BOOKING_TARGETS.filter((c) => !BOOKING_RECORD_TARGETS.includes(c)).map((c) => <option key={c} value={c}>{bookingTargetLabel(c, words)}</option>)}
                              </optgroup>
                              <optgroup label={t("entity.singular")}>
                                {BOOKING_RECORD_TARGETS.map((c) => <option key={c} value={c}>{bookingTargetLabel(c, words)}</option>)}
                              </optgroup>
                            </>
                          ) : (
                            <optgroup label={t("entity.singular")}>
                              {CORE_TARGETS.map((c) => <option key={c} value={c}>{CORE_LABELS[c]}</option>)}
                            </optgroup>
                          )}
                          {fields.length > 0 && (
                            <optgroup label="Custom fields">
                              {fields.map((f) => <option key={f.key} value={`custom.${f.key}`}>{f.label}{f.required ? " *" : ""}</option>)}
                            </optgroup>
                          )}
                        </NativeSelect>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">
                {isDeal
                  ? `When a row matches an existing ${singularLower} (same ${t("entity.singular", { case: "lower" })} and title in this pipeline)`
                  : isBooking
                    ? `When a row matches an existing ${singularLower} (same ${t("entity.singular", { case: "lower" })} and start time)`
                    : `When a row matches an existing ${singularLower} (same email or phone)`}
              </legend>
              {([
                ["skip", "Skip it", `Keep the existing ${singularLower} as it is.`],
                ["update", "Update it", isDeal ? "Set value, stage, close date, owner and custom fields from the file; nothing is cleared." : isBooking ? "Set title, end, status, who, resource, notes and custom fields from the file; nothing is cleared." : "Fill in values from the file; tags are added, nothing is cleared."],
                ["create", "Create a new one anyway", "May create duplicates."],
              ] as const).map(([v, l, hint]) => (
                <label key={v} className="flex items-start gap-2 text-sm">
                  <input type="radio" name={`${uid}-mode`} value={v} checked={mode === v} onChange={() => setMode(v)} className="mt-1 accent-[var(--primary)]" />
                  <span><span className="font-medium">{l}</span> <span className="text-muted-foreground">— {hint}</span></span>
                </label>
              ))}
            </fieldset>

            {linksRecords && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={createRecords} onChange={(e) => setCreateRecords(e.target.checked)} className="mt-1 accent-[var(--primary)]" data-import-create-records />
                <span>
                  <span className="font-medium">Create {t("entity.plural", { case: "lower" })} that don&apos;t exist yet</span>{" "}
                  <span className="text-muted-foreground">— matched by email, then phone; by name when a row has neither (and the name is unique). Otherwise such rows are skipped.</span>
                </span>
              </label>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor={`${uid}-tag`}>{linksRecords ? `Tag new ${t("entity.plural", { case: "lower" })}` : `Tag imported ${lower}`}</Label>
                <Input id={`${uid}-tag`} value={tag} onChange={(e) => setTag(e.target.value)} maxLength={40} placeholder="Leave empty for no tag" />
                <p className="text-xs text-muted-foreground">{linksRecords ? `Put on ${t("entity.plural", { case: "lower" })} this import creates, so they're easy to find later.` : "Makes this batch easy to find (and to clean up) later."}</p>
              </div>
              {usesDates && (
                <div className="grid gap-1.5">
                  <Label htmlFor={`${uid}-dates`}>Dates in the file look like</Label>
                  <NativeSelect id={`${uid}-dates`} value={dateFormat} onChange={(e) => setDateFormat(e.target.value as DateFormat)}>
                    <option value="ymd">2027-01-31 (year first)</option>
                    <option value="dmy">31/01/2027 (day first)</option>
                    <option value="mdy">01/31/2027 (month first)</option>
                  </NativeSelect>
                </div>
              )}
            </div>

            {problems.length > 0 && (
              <ul role="alert" className="grid gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                {problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            )}
            {progressBar}
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={busy || problems.length > 0} onClick={() => void runAll(true)}>{busy ? <Loader2 className="animate-spin" /> : null} Check {rows.length.toLocaleString()} {rows.length === 1 ? "row" : "rows"}</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => { setStep("upload"); setError(null); }}>Choose another file</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {(step === "review" || step === "importing") && review && (
        <Card>
          <CardHeader>
            <CardTitle>Review</CardTitle>
            <CardDescription>Nothing has been imported yet.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-review-counts>
              {[
                ["New", review.counts.ready, "ready"],
                ["Will update", review.counts.update, "update"],
                ["Duplicates skipped", review.counts.duplicate, "duplicate"],
                ["With problems", review.counts.error, "error"],
              ].map(([l, n, k]) => (
                <div key={k as string} className="rounded-lg border p-3" data-count={k}>
                  <dt className="text-xs text-muted-foreground">{l}</dt>
                  <dd className={cn("font-display text-2xl font-semibold tabular-nums", k === "error" && Number(n) > 0 && "text-destructive")}>{Number(n).toLocaleString()}</dd>
                </div>
              ))}
            </dl>
            {linksRecords && review.counts.newRecords > 0 && (
              <p className="text-sm text-muted-foreground" data-new-records>
                {review.counts.newRecords.toLocaleString()} new {review.counts.newRecords === 1 ? t("entity.singular", { case: "lower" }) : t("entity.plural", { case: "lower" })} will be created for rows that don&apos;t match one.
              </p>
            )}
            <ProblemTable results={review.results} rows={rows} headers={headers} mapping={mapping} />
            {(review.counts.error > 0 || review.counts.duplicate > 0) && (
              <div><Button type="button" variant="outline" onClick={() => problemsCsv(review.results)}><Download /> Download skipped rows (CSV)</Button></div>
            )}
            {progressBar}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={busy || toImport === 0}
                onClick={() => { setStep("importing"); void runAll(false); }}
                data-import-confirm
              >
                {busy ? <Loader2 className="animate-spin" /> : <Upload />} {toImport ? `Import ${toImport.toLocaleString()} ${toImport === 1 ? singularLower : lower}` : "Nothing to import"}
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setStep("map")}>Back to columns</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === "done" && final && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {final.failed ? <AlertTriangle className="size-5 text-destructive" aria-hidden /> : <CheckCircle2 className="size-5 text-primary" aria-hidden />}
              {final.failed ? "Import stopped" : "Import complete"}
            </CardTitle>
            <CardDescription role="status" data-import-result>
              {final.counts.created.toLocaleString()} created · {final.counts.updated.toLocaleString()} updated · {(final.counts.duplicate + final.counts.error).toLocaleString()} skipped
              {linksRecords && final.counts.newRecords > 0 && ` · ${final.counts.newRecords.toLocaleString()} new ${final.counts.newRecords === 1 ? t("entity.singular", { case: "lower" }) : t("entity.plural", { case: "lower" })}`}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {final.failed && <p role="alert" className="text-sm text-destructive">{final.failed}</p>}
            <div className="flex flex-wrap gap-2">
              {isBooking ? (
                <Button asChild><Link href={`/w/${slug}/bookings`}>View {plural.toLowerCase()}</Link></Button>
              ) : isDeal ? (
                <Button asChild><Link href={`/w/${slug}/pipeline?pipeline=${encodeURIComponent(pipelineKey)}&view=list`}>View {pipeline?.name ?? plural}</Link></Button>
              ) : (
                <Button asChild><Link href={tag.trim() ? `/w/${slug}/entities?tag=${encodeURIComponent(tag.trim())}` : `/w/${slug}/entities`}>View {tag.trim() ? `imported ${lower}` : plural.toLowerCase()}</Link></Button>
              )}
              {final.counts.duplicate + final.counts.error > 0 && <Button type="button" variant="outline" onClick={() => problemsCsv(final.results)}><Download /> Skipped rows (CSV)</Button>}
              <Button type="button" variant="ghost" onClick={() => { setStep("upload"); setFinal(null); setReview(null); setRows([]); }}>Import another file</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ProblemTable({ results, rows, headers, mapping }: { results: ImportRowResult[]; rows: string[][]; headers: string[]; mapping: string[] }) {
  const bad = results.filter((r) => r.status === "error" || r.status === "duplicate");
  if (!bad.length) return <p className="text-sm text-muted-foreground">Every row looks good.</p>;
  const nameCol = [mapping.indexOf("name"), mapping.indexOf("title"), mapping.indexOf("record_name")].find((i) => i >= 0) ?? -1;
  const label = (r: ImportRowResult) => {
    const row = rows[r.row - 2] ?? [];
    return nameCol >= 0 ? row[nameCol] : [mapping.indexOf("first_name"), mapping.indexOf("last_name")].map((i) => (i >= 0 ? row[i] : "")).filter(Boolean).join(" ") || headers.map((_, i) => row[i]).find(Boolean) || "";
  };
  return (
    <div className="relative overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[32rem] text-sm" data-problems>
        <caption className="px-3 py-2 text-left text-sm font-medium">Skipped rows{bad.length > 100 ? ` (first 100 of ${bad.length.toLocaleString()})` : ""}</caption>
        <thead className="bg-secondary/50 text-left text-xs text-muted-foreground">
          <tr><th scope="col" className="px-3 py-2 font-medium">Row</th><th scope="col" className="px-3 py-2 font-medium">Name</th><th scope="col" className="px-3 py-2 font-medium">Why</th></tr>
        </thead>
        <tbody className="divide-y">
          {bad.slice(0, 100).map((r) => (
            <tr key={r.row} data-problem-row={r.row}>
              <td className="px-3 py-2 tabular-nums">{r.row}</td>
              <td className="px-3 py-2">{label(r) || "—"}</td>
              <td className={cn("px-3 py-2", r.status === "error" ? "text-destructive" : "text-muted-foreground")}>{r.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
