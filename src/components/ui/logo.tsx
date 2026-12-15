import { cn } from "@/lib/utils";

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-display text-base font-semibold", className)}>
      <span aria-hidden className="grid size-7 place-items-center rounded-md bg-primary text-primary-foreground">N</span>
      NicheFlow
    </span>
  );
}
