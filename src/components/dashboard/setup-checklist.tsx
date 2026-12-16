import { CheckCircle2, Circle } from "lucide-react";
import Link from "next/link";
import type { Translator } from "@/lib/terminology";

type Done = { record: boolean; move: boolean; field: boolean; webhook: boolean };

/** PRD §4 step 7: a 4-step getting-started checklist, shown to admins until everything is done. */
export function SetupChecklist({ done, slug, t }: { done: Done; slug: string; t: Translator }) {
  const steps = [
    { key: "record", done: done.record, label: t.action("add", "entity"), href: `/w/${slug}/entities?new=1` },
    { key: "move", done: done.move, label: `Move a ${t("deal.singular", { case: "lower" })} to another stage`, href: `/w/${slug}/pipeline` },
    { key: "field", done: done.field, label: "Add a custom field", href: null },
    { key: "webhook", done: done.webhook, label: "Connect a webhook (n8n, Zapier…)", href: null },
  ];
  const completed = steps.filter((s) => s.done).length;

  return (
    <section aria-labelledby="setup-title" className="rounded-xl border border-primary/30 bg-accent/30 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="setup-title" className="font-semibold">Get set up</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{completed} of {steps.length} done</span>
      </div>
      <ol className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s) => {
          const Icon = s.done ? CheckCircle2 : Circle;
          const body = (
            <>
              <Icon className={s.done ? "size-4 text-primary" : "size-4 text-muted-foreground"} aria-hidden />
              <span className={s.done ? "text-muted-foreground line-through" : ""}>{s.label}</span>
              <span className="sr-only">{s.done ? "(done)" : "(to do)"}</span>
              {!s.href && !s.done && <span className="ml-auto text-xs text-muted-foreground">Settings · soon</span>}
            </>
          );
          return (
            <li key={s.key}>
              {s.href && !s.done ? (
                <Link href={s.href} className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:border-primary/60">{body}</Link>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
