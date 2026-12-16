"use client";

import { Download, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { clearDemoDataAction, deleteWorkspaceAction } from "@/server/actions/workspace-admin.actions";
import { ConfirmButton, SettingsSection, StatusLine, useRunner } from "./kit";

type DemoCounts = { entities: number; deals: number; bookings: number; invoices: number };

/** Settings → General, below the form: config export, sample data, owner data export and deletion. */
export function WorkspaceData({ slug, demo, isOwner, retentionDays }: { slug: string; demo: DemoCounts; isOwner: boolean; retentionDays: number }) {
  const { t } = useNiche();
  const router = useRouter();
  const sample = useRunner();
  const danger = useRunner();
  const [confirm, setConfirm] = useState("");

  const parts = [
    `${demo.entities} ${t(demo.entities === 1 ? "entity.singular" : "entity.plural", { case: "lower" })}`,
    demo.deals && `${demo.deals} ${t(demo.deals === 1 ? "deal.singular" : "deal.plural", { case: "lower" })}`,
    demo.bookings && `${demo.bookings} ${t(demo.bookings === 1 ? "booking.singular" : "booking.plural", { case: "lower" })}`,
    demo.invoices && `${demo.invoices} ${t(demo.invoices === 1 ? "invoice.singular" : "invoice.plural", { case: "lower" })}`,
  ].filter(Boolean);

  return (
    <div className="grid grid-cols-1 gap-6">
      <SettingsSection
        title="Configuration"
        description="Download this workspace's terminology, pipelines, fields, KPIs and automations as a niche file. Import it when you create another workspace (Custom → Import JSON). Records are not included."
      >
        <div>
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/w/${slug}/blueprint`} download data-config-export><Download aria-hidden /> Export niche JSON</a>
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Sample data"
        description={demo.entities > 0
          ? `This workspace still has the sample records from setup: ${parts.join(", ")}. Clearing deletes them and everything linked to them. Your own records are not touched.`
          : "No sample records left. Everything here is yours."}
      >
        {demo.entities > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <ConfirmButton
              label={<><Trash2 aria-hidden /> Clear sample data</>}
              confirmLabel={`Delete ${demo.entities} sample ${t(demo.entities === 1 ? "entity.singular" : "entity.plural", { case: "lower" })}`}
              disabled={sample.pending}
              onConfirm={() => sample.run(() => clearDemoDataAction(slug), { success: (c) => `Removed ${c.entities} sample records.` })}
            />
          </div>
        )}
        <StatusLine status={sample.status} />
      </SettingsSection>

      {isOwner && (
        <SettingsSection
          title="Export all data"
          description="Everything in this workspace as one JSON file: members, configuration and every record, including the audit log. Secrets and password hashes are never included."
        >
          <div>
            <Button variant="outline" size="sm" asChild>
              <a href={`/api/w/${slug}/data-export`} download data-full-export><Download aria-hidden /> Download data export</a>
            </Button>
          </div>
        </SettingsSection>
      )}

      {isOwner && (
        <SettingsSection
          id="danger-zone"
          title="Delete workspace"
          description={`Everyone loses access immediately, API keys stop working and webhooks stop sending. The data is kept for ${retentionDays} days, then permanently deleted. To keep a copy, export it first.`}
        >
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              danger.run(() => deleteWorkspaceAction(slug, confirm), {
                refresh: false,
                onOk: () => router.replace("/app"),
              });
            }}
          >
            <label className="grid gap-1.5 text-sm">
              <span>Type <strong className="font-mono">{slug}</strong> to confirm</span>
              <Input id="delete-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} className="w-64" />
            </label>
            <Button type="submit" variant="destructive" disabled={confirm !== slug || danger.pending}>
              <Trash2 aria-hidden /> Delete workspace
            </Button>
          </form>
          <StatusLine status={danger.status} />
          <p className="text-sm text-muted-foreground">
            Handing the workspace over instead? Make the new person an Owner in <a href={`/w/${slug}/settings/members`} className="underline underline-offset-4">Members</a>, then change your own role.
          </p>
        </SettingsSection>
      )}
    </div>
  );
}
