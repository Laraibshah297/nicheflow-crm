import { z } from "zod";
import { buildCustomDataSchema, type FieldDefinitionLike } from "@/lib/custom-fields";

/** Core (non-custom) entity columns. customData is validated separately against field definitions. */
export const entityCoreSchema = z.object({
  kind: z.enum(["PERSON", "ORGANIZATION"]).default("PERSON"),
  name: z.string().trim().min(1, "Name is required").max(200),
  email: z.union([z.string().trim().toLowerCase().email("Enter a valid email"), z.literal("")]).optional(),
  phone: z.union([z.string().trim().regex(/^\+?[0-9 ()-]{6,20}$/, "Enter a valid phone number"), z.literal("")]).optional(),
  ownerId: z.string().max(40).optional().or(z.literal("")),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

export const entityInputSchema = entityCoreSchema.extend({ customData: z.record(z.string(), z.unknown()).default({}) });
export type EntityInput = z.input<typeof entityInputSchema>;

/** Full form schema = core + customData built from the tenant's ENTITY field definitions. */
export function buildEntityFormSchema(defs: FieldDefinitionLike[]) {
  return entityCoreSchema.extend({ customData: buildCustomDataSchema(defs) });
}

export const idSchema = z.string().min(1).max(40);

export const logActivitySchema = z.object({
  type: z.enum(["NOTE", "CALL", "EMAIL", "MEETING"]),
  body: z.string().trim().min(1, "Write something").max(5000),
  entityId: idSchema.optional(),
  dealId: idSchema.optional(),
}).refine((a) => a.entityId || a.dealId, { message: "Attach to a record", path: ["entityId"] });

export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;

/** Due date is a calendar date in the workspace zone; an optional "HH:MM" makes it a timed task. */
export const createTaskSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().trim().max(2000).optional().or(z.literal("")),
  dueAt: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"), z.literal("")]).optional(),
  dueTime: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time"), z.literal("")]).optional(),
  priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
  assigneeId: idSchema.optional().or(z.literal("")),
  entityId: idSchema.optional().or(z.literal("")),
  dealId: idSchema.optional().or(z.literal("")),
}).refine((t) => !t.dueTime || t.dueAt, { message: "Pick a date for this time", path: ["dueAt"] });
export type CreateTaskInput = z.input<typeof createTaskSchema>;

export const ENTITY_PAGE_SIZE = 25;
