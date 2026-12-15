import { z } from "zod";
import { NICHE_KEYS } from "@/types/blueprint";

export const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;

/** Shared by the onboarding wizard (client) and TenantService.createWorkspace (server). */
export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2, "At least 2 characters").max(80),
  slug: z.string().trim().regex(SLUG_REGEX, "3–48 chars: lowercase letters, numbers and dashes").optional(),
  nicheKey: z.enum(NICHE_KEYS, { errorMap: () => ({ message: "Pick an industry" }) }),
  /** Only for nicheKey = "custom" from the Custom Niche Builder; validated by BlueprintService */
  customBlueprint: z.unknown().optional(),
  currency: z.string().length(3).toUpperCase().optional(),
  timezone: z.string().min(1).max(64).default("UTC"),
  country: z.string().length(2).toUpperCase().optional(),
  demoData: z.boolean().default(true),
});
export type CreateWorkspaceInput = z.input<typeof createWorkspaceSchema>;

export const CURRENCIES = ["USD", "EUR", "GBP", "PKR", "AED", "SAR", "INR", "CAD", "AUD"] as const;
export const COUNTRIES: Array<[code: string, name: string]> = [
  ["PK", "Pakistan"], ["AE", "United Arab Emirates"], ["SA", "Saudi Arabia"], ["US", "United States"],
  ["GB", "United Kingdom"], ["IN", "India"], ["CA", "Canada"], ["AU", "Australia"], ["DE", "Germany"],
];
