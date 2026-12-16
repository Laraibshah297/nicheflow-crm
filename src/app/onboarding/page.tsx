import type { Metadata } from "next";
import Link from "next/link";
import { OnboardingWizard, type NicheOption } from "@/components/onboarding/onboarding-wizard";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { Logo } from "@/components/ui/logo";
import { nicheList } from "@/config/niches";
import { requireUser } from "@/server/auth/context";
import { BlueprintService } from "@/server/services/blueprint.service";
import { WorkspaceService } from "@/server/services/workspace.service";

export const metadata: Metadata = { title: "Set up your workspace" };

export default async function OnboardingPage() {
  const userId = await requireUser();
  const existing = await WorkspaceService.listForUser(userId);

  // Serializable niche summaries; icons rendered on the server so lucide's full map never ships to the client.
  const niches: NicheOption[] = nicheList().map((bp) => {
    const pipeline = bp.pipelines.find((p) => p.isDefault) ?? bp.pipelines[0];
    return {
      key: bp.key,
      name: bp.name,
      tagline: bp.tagline,
      description: bp.description,
      icon: <DynamicIcon name={bp.icon} className="size-5" aria-hidden />,
      defaultCurrency: bp.defaultCurrency ?? "USD",
      terms: { entity: bp.terminology.entity.plural, deal: bp.terminology.deal.plural, booking: bp.terminology.booking.plural },
      pipelines: bp.pipelines.map((p) => p.name),
      stages: pipeline.stages.map((s) => ({ name: s.name, color: s.color ?? "#71717A", outcome: s.isWon ? "won" : s.isLost ? "lost" : null })),
      fields: bp.fields.slice(0, 8).map((f) => ({ label: f.label, type: f.type })),
      fieldCount: bp.fields.length,
      kpis: bp.kpis.map((k) => k.label),
      demoCount: bp.demo.entities.length,
    };
  });

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <header className="mb-8 flex items-center justify-between">
        <Logo />
        {existing.length > 0 && (
          <Link href="/app" className="text-sm text-muted-foreground hover:text-foreground">Back to my workspaces</Link>
        )}
      </header>
      <OnboardingWizard niches={niches} customTemplate={BlueprintService.template("custom")} />
    </main>
  );
}
