import type { WorkspaceField } from "@/server/services/workspace.service";

/** Stored customData → form-input values (datetime-local needs "YYYY-MM-DDTHH:mm" in local time). */
export function toFormValues(fields: WorkspaceField[], data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = data[f.key];
    if (f.type === "datetime" && typeof v === "string" && v) {
      const d = new Date(v);
      out[f.key] = Number.isNaN(d.getTime()) ? "" : new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    } else if (f.type === "multiselect") out[f.key] = Array.isArray(v) ? v : [];
    else if (f.type === "boolean") out[f.key] = Boolean(v);
    else out[f.key] = v ?? "";
  }
  return out;
}

/** Form-input values → API values (datetime-local is interpreted in the user's browser timezone). */
export function fromFormValues(fields: WorkspaceField[], values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values };
  for (const f of fields) {
    const v = values[f.key];
    if (f.type === "datetime" && typeof v === "string" && v) {
      const d = new Date(v);
      out[f.key] = Number.isNaN(d.getTime()) ? v : d.toISOString();
    }
  }
  return out;
}
