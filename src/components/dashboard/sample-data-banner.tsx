"use client";

import { FlaskConical, Trash2 } from "lucide-react";
import Link from "next/link";
import { ConfirmButton, StatusLine, useRunner } from "@/components/settings/kit";
import { clearDemoDataAction } from "@/server/actions/workspace-admin.actions";

/** Shown to admins while onboarding sample records remain. One click (plus confirm) clears them. */
export function SampleDataBanner({ slug, count, entityPlural }: { slug: string; count: number; entityPlural: string }) {
  const { run, pending, status } = useRunner();
  return (
    <section aria-label="Sample data" className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed bg-card px-4 py-3" data-sample-banner>
      <FlaskConical className="size-5 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">
        You&apos;re exploring with <strong>{count} sample {entityPlural.toLowerCase()}</strong>. Clear them when you&apos;re ready to start for real.{" "}
        <Link href={`/w/${slug}/settings`} className="text-muted-foreground underline-offset-4 hover:underline">More in Settings</Link>
      </p>
      <ConfirmButton
        label={<><Trash2 aria-hidden /> Clear sample data</>}
        confirmLabel="Delete sample records"
        disabled={pending}
        onConfirm={() => run(() => clearDemoDataAction(slug), { success: (c) => `Removed ${c.entities} sample records.` })}
      />
      <StatusLine status={status} className="basis-full empty:hidden" />
    </section>
  );
}
