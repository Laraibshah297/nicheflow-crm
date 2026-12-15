"use client";

import { createContext, useContext, useMemo } from "react";
import type { Role } from "@/lib/rbac";
import { createTranslator, type Translator } from "@/lib/terminology";
import type { WorkspaceConfig } from "@/server/services/workspace.service";
import type { FieldTarget, NicheKey, Terminology } from "@/types/blueprint";

export type NicheContextValue = {
  workspace: { slug: string; name: string; currency: string; timezone: string };
  niche: NicheKey;
  role: Role;
  terminology: Terminology;
  config: WorkspaceConfig;
};

const NicheContext = createContext<NicheContextValue | null>(null);

/** Mounted once in the workspace layout with the tenant's materialised config (docs/02 §3.2). */
export function NicheProvider({ value, children }: { value: NicheContextValue; children: React.ReactNode }) {
  return <NicheContext.Provider value={value}>{children}</NicheContext.Provider>;
}

/** `const { t } = useNiche(); t("entity.plural") // "Patients"` */
export function useNiche(): NicheContextValue & {
  t: Translator;
  fieldsFor: (target: FieldTarget) => WorkspaceConfig["fields"];
  formatMoney: (n: number) => string;
} {
  const ctx = useContext(NicheContext);
  if (!ctx) throw new Error("useNiche() must be used inside <NicheProvider>");
  return useMemo(() => {
    const money = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: ctx.workspace.currency,
      maximumFractionDigits: 0,
    });
    return {
      ...ctx,
      t: createTranslator(ctx.terminology),
      fieldsFor: (target: FieldTarget) => ctx.config.fields.filter((f) => f.target === target),
      formatMoney: (n: number) => money.format(n),
    };
  }, [ctx]);
}
