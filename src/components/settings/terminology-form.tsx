"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createTranslator } from "@/lib/terminology";
import { updateTerminologyAction } from "@/server/actions/settings.actions";
import { TERM_KEYS, type TermKey, type Terminology } from "@/types/blueprint";
import { SettingsSection, StatusLine, fieldError, useRunner } from "./kit";

const TERM_HINT: Record<TermKey, string> = {
  entity: "The people or things you serve (contacts, patients, vehicles…)",
  deal: "What moves through your pipeline",
  booking: "Scheduled appointments or slots",
  resource: "What gets booked (chair, bay, room)",
  task: "To-dos",
  quote: "Estimates sent before work",
  invoice: "Bills sent after work",
  pipeline: "The board itself",
};

export function TerminologyForm({ slug, initial, template }: { slug: string; initial: Terminology; template: Terminology | null }) {
  const [terms, setTerms] = useState(initial);
  const { run, pending, status } = useRunner();
  const t = createTranslator(terms);
  const dirty = JSON.stringify(terms) !== JSON.stringify(initial);
  const set = (k: TermKey, part: "singular" | "plural", v: string) => setTerms((x) => ({ ...x, [k]: { ...x[k], [part]: v } }));

  return (
    <form
      className="grid gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => updateTerminologyAction(slug, terms), { success: "Terminology saved. Navigation and forms now use the new words." });
      }}
    >
      <SettingsSection
        title="Terminology"
        description="Rename the building blocks of the CRM to match how your team talks. This only changes labels; data, keys and integrations are unaffected."
        actions={
          template && (
            <Button type="button" variant="outline" size="sm" onClick={() => setTerms(template)} disabled={JSON.stringify(terms) === JSON.stringify(template)}>
              Reset to template
            </Button>
          )
        }
      >
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 font-medium">Term</th>
                <th className="py-2 font-medium">Singular</th>
                <th className="py-2 font-medium">Plural</th>
              </tr>
            </thead>
            <tbody>
              {TERM_KEYS.map((k) => (
                <tr key={k} className="border-t align-top">
                  <th scope="row" className="py-2 pr-4 text-left font-normal">
                    <code className="text-xs">{k}</code>
                    <p className="text-xs text-muted-foreground">{TERM_HINT[k]}</p>
                  </th>
                  {(["singular", "plural"] as const).map((part) => {
                    const err = fieldError(status, `${k}.${part}`);
                    return (
                      <td key={part} className="py-2 pr-3">
                        <Input aria-label={`${k} ${part}`} value={terms[k][part]} maxLength={40} onChange={(e) => set(k, part, e.target.value)} aria-invalid={!!err} />
                        {err && <p className="mt-1 text-xs text-destructive">{err}</p>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SettingsSection>
      <SettingsSection title="Preview">
        <ul className="flex flex-wrap gap-2 text-sm" aria-label="Preview of labels">
          {[t("entity.plural"), t("deal.plural"), t("booking.plural"), t.action("add", "entity"), t.action("add", "deal"), t.empty("deal")].map((x) => (
            <li key={x} className="rounded-md border px-2.5 py-1">{x}</li>
          ))}
        </ul>
      </SettingsSection>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || !dirty}>{pending ? "Saving…" : "Save terminology"}</Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}
