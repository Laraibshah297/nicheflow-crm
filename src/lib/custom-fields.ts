import { z } from "zod";
import type { FieldType, FieldValidation } from "@/types/blueprint";

/**
 * Minimal shape shared by blueprint `FieldBlueprint`s and DB `CustomFieldDefinition` rows,
 * so the SAME schema builder runs on the client (RHF resolver) and the server (actions/API).
 */
export interface FieldDefinitionLike {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean | null;
  options?: unknown;
  validation?: unknown;
  archivedAt?: Date | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^\+?[0-9 ()-]{6,20}$/;

function asOptions(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((o): o is string => typeof o === "string") : [];
}

function asValidation(raw: unknown): FieldValidation {
  return raw && typeof raw === "object" ? (raw as FieldValidation) : {};
}

/** Zod schema for one field value (always optional/nullable at this level; required handled below). */
export function fieldValueSchema(def: FieldDefinitionLike): z.ZodTypeAny {
  const v = asValidation(def.validation);
  const label = def.label;

  const numeric = (base: z.ZodNumber) => {
    let s = base;
    if (v.min !== undefined) s = s.min(v.min, `${label} must be ≥ ${v.min}`);
    if (v.max !== undefined) s = s.max(v.max, `${label} must be ≤ ${v.max}`);
    return s;
  };

  switch (def.type) {
    case "text":
    case "textarea": {
      let s = z.string().trim().max(def.type === "text" ? 500 : 10_000);
      if (v.pattern) s = s.regex(new RegExp(v.pattern), v.patternMessage ?? `${label} has an invalid format`);
      if (v.min !== undefined) s = s.min(v.min);
      if (v.max !== undefined) s = s.max(v.max);
      return s;
    }
    case "number":
      return numeric(z.coerce.number({ invalid_type_error: `${label} must be a number` }));
    case "currency":
      return numeric(z.coerce.number({ invalid_type_error: `${label} must be an amount` })).transform(
        (n) => Math.round(n * 100) / 100,
      );
    case "date":
      return z.string().regex(ISO_DATE, `${label} must be a date (YYYY-MM-DD)`);
    case "datetime":
      return z.string().refine((s) => !Number.isNaN(Date.parse(s)), `${label} must be a date & time`);
    case "boolean":
      return z.preprocess((x) => (x === "true" ? true : x === "false" ? false : x), z.boolean());
    case "email":
      return z.string().trim().email(`${label} must be a valid email`);
    case "phone":
      return z.string().trim().regex(PHONE, `${label} must be a valid phone number`);
    case "url":
      return z.string().trim().url(`${label} must be a valid URL`);
    case "select": {
      const opts = asOptions(def.options);
      return opts.length ? z.enum(opts as [string, ...string[]]) : z.string();
    }
    case "multiselect": {
      const opts = asOptions(def.options);
      return z.array(opts.length ? z.enum(opts as [string, ...string[]]) : z.string()).max(50);
    }
  }
}

const isEmpty = (x: unknown) => x === undefined || x === null || x === "" || (Array.isArray(x) && x.length === 0);

/**
 * Build the Zod schema for a record's `customData` from its field definitions.
 * - Unknown keys are stripped (never trust client keys — they become JSONB keys).
 * - Archived fields are ignored on write.
 * - Empty values normalise to `null` for optional fields; required fields reject them.
 */
export function buildCustomDataSchema(defs: FieldDefinitionLike[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const def of defs) {
    if (def.archivedAt) continue;
    const value = fieldValueSchema(def);
    shape[def.key] = def.required
      ? z
          .unknown()
          .superRefine((x, ctx) => {
            // fatal → stop here, so the user sees one clear message instead of a type error
            if (isEmpty(x)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${def.label} is required`, fatal: true });
          })
          .pipe(value)
      : z.preprocess((x) => (isEmpty(x) ? null : x), value.nullable()).optional();
  }
  return z.object(shape).strip();
}

export type CustomData = Record<string, unknown>;
