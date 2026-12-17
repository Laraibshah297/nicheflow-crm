import { getBlueprint } from "@/config/niches";
import { PlanService } from "./plan.service";
import { slugify } from "@/lib/utils";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import { withTransaction } from "@/server/repositories/transaction";
import { createWorkspaceSchema, type CreateWorkspaceInput } from "@/lib/validation/workspace";
import type { NicheBlueprint } from "@/types/blueprint";
import { validateBlueprint } from "@/lib/validation/blueprint";
import { BlueprintService } from "./blueprint.service";
import { ValidationError } from "./errors";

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
      const candidate = { ...(input.customBlueprint as object), key: "custom" };
      const problems = validateBlueprint(candidate);
      if (problems.length) throw new ValidationError(`The custom niche is invalid: ${problems.slice(0, 3).join("; ")}`);
      blueprint = candidate as NicheBlueprint;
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
            ...PlanService.trialFields(),
          },
          userId,
        );
        const summary = await BlueprintService.provision(tx, tenant.id, blueprint, {
          demoData: input.demoData,
          ownerMembershipId: membership.id,
          timezone: tenant.timezone,
        });
        return { tenant, membership, summary };
      },
      { timeoutMs: 60_000 },
    );
  },
};

export { createWorkspaceSchema, type CreateWorkspaceInput };
