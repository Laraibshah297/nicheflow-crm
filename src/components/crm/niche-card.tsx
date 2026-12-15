import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import type { NicheBlueprint } from "@/types/blueprint";

/** Onboarding niche card: icon, name, description, and a preview of the niche's own vocabulary. */
export function NicheCard({ blueprint }: { blueprint: NicheBlueprint }) {
  const t = blueprint.terminology;
  const defaultPipeline = blueprint.pipelines.find((p) => p.isDefault) ?? blueprint.pipelines[0];
  return (
    <Card className="group h-full transition-colors hover:border-primary/60">
      <CardHeader>
        <div className="mb-2 flex size-10 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <DynamicIcon name={blueprint.icon} className="size-5" aria-hidden />
        </div>
        <CardTitle>{blueprint.name}</CardTitle>
        <CardDescription>{blueprint.description}</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {[t.entity.plural, t.deal.plural, t.booking.plural].map((term) => (
            <Badge key={term} variant="lime">{term}</Badge>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {defaultPipeline.stages.filter((s) => !s.isLost).map((s) => s.name).join(" → ")}
        </p>
        <p className="text-xs text-muted-foreground">
          {blueprint.fields.length} fields · {blueprint.kpis.length} KPIs · {blueprint.automations.length} automations
        </p>
      </CardContent>
    </Card>
  );
}
