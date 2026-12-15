import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { NicheCard } from "@/components/crm/niche-card";
import { Button } from "@/components/ui/button";
import { nicheList } from "@/config/niches";

export default function HomePage() {
  const niches = nicheList();
  return (
    <main className="mx-auto max-w-6xl px-6 py-16">
      <section className="mb-12 max-w-2xl">
        <p className="mb-3 text-sm font-medium text-primary">NicheFlow CRM</p>
        <h1 className="text-4xl font-semibold sm:text-5xl">The CRM that speaks your industry&apos;s language.</h1>
        <p className="mt-4 text-lg text-muted-foreground">
          Pick your niche and your workspace adapts: terminology, pipeline stages, custom fields, KPIs and automations.
        </p>
        <div className="mt-6 flex gap-3">
          <Button size="lg" asChild>
            <Link href="/signup">
              Create workspace <ArrowRight />
            </Link>
          </Button>
          <Button size="lg" variant="outline" asChild>
            <Link href="/login">Sign in</Link>
          </Button>
        </div>
      </section>
      <section aria-labelledby="niches-heading">
        <h2 id="niches-heading" className="mb-6 text-xl font-semibold">
          {niches.length} ready-made niche blueprints
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {niches.map((bp) => (
            <NicheCard key={bp.key} blueprint={bp} />
          ))}
        </div>
      </section>
    </main>
  );
}
