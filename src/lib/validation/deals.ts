import { z } from "zod";
import { buildCustomDataSchema, type FieldDefinitionLike } from "@/lib/custom-fields";
import { idSchema } from "./records";

const money = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? 0 : typeof v === "string" ? Number(v) : v),
  z.number({ invalid_type_error: "Enter an amount" }).finite("Enter an amount").min(0, "Can't be negative").max(999_999_999_999.99, "Too large"),
);

/** Core (non-custom) deal columns. customData is validated against the tenant's DEAL field definitions. */
export const dealCoreSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  entityId: idSchema.or(z.literal("")).refine((v) => v !== "", "Choose a record"),
  stageId: idSchema,
  value: money,
  expectedCloseAt: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date"), z.literal("")]).optional(),
  ownerId: idSchema.optional().or(z.literal("")),
});

export const dealInputSchema = dealCoreSchema.extend({ customData: z.record(z.unknown()).default({}) });
export type DealInput = z.input<typeof dealInputSchema>;

export function buildDealFormSchema(defs: FieldDefinitionLike[]) {
  return dealCoreSchema.extend({ customData: buildCustomDataSchema(defs) });
}

/**
 * A Kanban move. The client sends the card's new neighbours (not a position) and the server
 * derives a fractional position from their current values (docs/05 §3).
 */
export const moveDealSchema = z.object({
  dealId: idSchema,
  toStageId: idSchema,
  beforeId: idSchema.nullable().default(null),
  afterId: idSchema.nullable().default(null),
});
export type MoveDealInput = z.input<typeof moveDealSchema>;

/**
 * Column quick-add (PRD: "just name + phone"). Creates the entity, or reuses one with the same
 * phone, plus a deal in the given stage. Required custom fields are filled in later.
 */
export const quickAddDealSchema = z.object({
  stageId: idSchema,
  name: z.string().trim().min(1, "Name is required").max(200),
  phone: z.union([z.string().trim().regex(/^\+?[0-9 ()-]{6,20}$/, "Enter a valid phone number"), z.literal("")]).optional(),
  value: money.optional(),
});
export type QuickAddDealInput = z.input<typeof quickAddDealSchema>;

/** Board query limit per pipeline. Beyond it the board tells the user to filter. */
export const BOARD_LIMIT = 500;
