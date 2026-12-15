import { z } from "zod";
import { getBlueprint } from "@/config/niches";
import { slugify } from "@/lib/utils";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import { withTransaction } from "@/server/repositories/transaction";
import { NICHE_KEYS, type NicheBlueprint } from "@/types/blueprint";
import { BlueprintService, assertValidBlueprint } from "./blueprint.service";

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/, "3–48 chars: lowercase letters, numbers and dashes")
    .optional(),
  nicheKey: z.enum(NICHE_KEYS),
  /** Only for nicheKey = "custom" from the Custom Niche Builder; validated by BlueprintService */
  customBlueprint: z.unknown().optional(),
  currency: z.string().length(3).toUpperCase().optional(),
  timezone: z.string().min(1).max(64).default("UTC"),
  country: z.string().max(2).optional(),
  demoData: z.boolean().default(true),
});
export type CreateWorkspaceInput = z.input<typeof createWorkspaceSchema>;

export const TenantService = {
  /** Find a free slug based on `base` (`acme`, `acme-2`, …). */
  async availableSlug(base: string): Promise<string> {
    const root = slugify(base) || "workspace";
    for (let i = 1; i < 50; i++) {
      const candidate = i === 1 ? root : `${root}-${i}`;
      if (!(await tenantRepository.slugExists(candidate))) return candidate;
    }
    return `${root}-${Date.now().toString(36)}`;
  },

  /**
   * Onboarding: create workspace + OWNER membership + materialise the niche blueprint
   * (and optional demo data) in ONE transaction. Rolls back entirely on any failure.
   */
  async createWorkspace(userId: string, rawInput: CreateWorkspaceInput) {
    const input = createWorkspaceSchema.parse(rawInput);

    let blueprint: NicheBlueprint = getBlueprint(input.nicheKey);
    if (input.nicheKey === "custom" && input.customBlueprint) {
      assertValidBlueprint(input.customBlueprint);
      blueprint = { ...input.customBlueprint, key: "custom" };
    }

    const slug = input.slug ?? (await this.availableSlug(input.name));

    return withTransaction(
      async (tx) => {
        const { tenant, membership } = await tenantRepository.createWithOwner(
          tx,
          {
            name: input.name,
            slug,
            nicheKey: blueprint.key,
            nicheVersion: blueprint.version,
            terminology: blueprint.terminology,
            customBlueprint: blueprint.key === "custom" ? (blueprint as never) : undefined,
            settings: { staffSeesAllRecords: true, bookingResources: blueprint.bookingResources },
            currency: input.currency ?? blueprint.defaultCurrency ?? "USD",
            timezone: input.timezone,
            country: input.country ?? null,
          },
          userId,
        );
        const summary = await BlueprintService.provision(tx, tenant.id, blueprint, {
          demoData: input.demoData,
          ownerMembershipId: membership.id,
        });
        return { tenant, membership, summary };
      },
      { timeoutMs: 60_000 },
    );
  },
};
