import type { NicheBlueprint, StageBlueprint, Terminology } from "@/types/blueprint";

/** Identity helper that gives full type-checking + autocomplete to blueprint files. */
export const defineBlueprint = (b: NicheBlueprint): NicheBlueprint => b;

/** Stage colour ramp: cool → lime for progress, emerald for won, rose for lost. */
const RAMP = ["#71717A", "#60A5FA", "#38BDF8", "#818CF8", "#A78BFA", "#F59E0B", "#FB923C", "#FACC15", "#A3E635"];
export const WON_COLOR = "#22C55E";
export const LOST_COLOR = "#F43F5E";

/**
 * Build stages from a compact tuple list, auto-colouring open stages along the ramp.
 * `[key, name, probability, "won" | "lost"?]`
 */
export function stages(
  list: Array<[key: string, name: string, probability: number, flag?: "won" | "lost"]>,
): StageBlueprint[] {
  const open = list.filter(([, , , f]) => !f).length;
  let i = 0;
  return list.map(([key, name, probability, flag]) => {
    if (flag === "won") return { key, name, probability, isWon: true, color: WON_COLOR };
    if (flag === "lost") return { key, name, probability, isLost: true, color: LOST_COLOR };
    const idx = open <= 1 ? 0 : Math.round((i++ * (RAMP.length - 1)) / (open - 1));
    return { key, name, probability, color: RAMP[idx] };
  });
}

/** Generic terms; niches override what they need. */
export function terms(overrides: Partial<Terminology>): Terminology {
  return {
    entity: { singular: "Contact", plural: "Contacts" },
    deal: { singular: "Deal", plural: "Deals" },
    booking: { singular: "Booking", plural: "Bookings" },
    resource: { singular: "Resource", plural: "Resources" },
    task: { singular: "Task", plural: "Tasks" },
    quote: { singular: "Quote", plural: "Quotes" },
    invoice: { singular: "Invoice", plural: "Invoices" },
    pipeline: { singular: "Pipeline", plural: "Pipelines" },
    ...overrides,
  };
}
