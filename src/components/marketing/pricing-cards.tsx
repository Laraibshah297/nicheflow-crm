import { Check } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatPrice, planList, TRIAL_DAYS } from "@/config/plans";
import { cn } from "@/lib/utils";

export function PricingCards({ supportEmail }: { supportEmail: string }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3" data-pricing>
      {planList().map((p) => {
        const featured = p.key === "pro";
        return (
          <div
            key={p.key}
            data-plan={p.key}
            className={cn("flex flex-col rounded-2xl border bg-card p-6", featured ? "border-primary/70 shadow-lg shadow-primary/10" : "border-border")}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-semibold">{p.name}</h3>
              {featured && <Badge variant="lime">Most popular</Badge>}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{p.tagline}</p>
            <p className="mt-5">
              <span className="font-display text-4xl font-semibold">{formatPrice(p.price)}</span>
              <span className="text-sm text-muted-foreground"> / workspace / month</span>
            </p>
            <ul className="mt-6 space-y-2.5 text-sm">
              {p.highlights.map((h) => (
                <li key={h} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  {h}
                </li>
              ))}
            </ul>
            <div className="mt-auto pt-6">
              {p.key === "business" ? (
                <Button variant="outline" className="w-full" asChild>
                  <a href={`mailto:${supportEmail}?subject=${encodeURIComponent("NicheFlow Business plan")}`}>Talk to us</a>
                </Button>
              ) : (
                <Button variant={featured ? "default" : "outline"} className="w-full" asChild>
                  <Link href="/signup">{featured ? `Start ${TRIAL_DAYS}-day free trial` : "Start free"}</Link>
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
