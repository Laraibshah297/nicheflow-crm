import type { NicheBlueprint, NicheKey } from "@/types/blueprint";
import { accounting } from "./accounting";
import { custom } from "./custom";
import { dental } from "./dental";
import { ecommerce } from "./ecommerce";
import { fintech } from "./fintech";
import { garage } from "./garage";
import { law } from "./law";
import { medical } from "./medical";
import { realEstate } from "./real-estate";
import { software } from "./software";

/** The blueprint registry. Order = order of niche cards in onboarding. */
export const NICHE_BLUEPRINTS: Record<NicheKey, NicheBlueprint> = {
  dental,
  medical,
  garage,
  software,
  fintech,
  accounting,
  ecommerce,
  real_estate: realEstate,
  law,
  custom,
};

export const nicheList = (): NicheBlueprint[] => Object.values(NICHE_BLUEPRINTS);

export function getBlueprint(key: string): NicheBlueprint {
  const bp = NICHE_BLUEPRINTS[key as NicheKey];
  if (!bp) throw new Error(`Unknown niche blueprint: ${key}`);
  return bp;
}

export function isNicheKey(key: string): key is NicheKey {
  return key in NICHE_BLUEPRINTS;
}
