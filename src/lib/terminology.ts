import type { TermKey, Terminology } from "@/types/blueprint";

export type TermPath = `${TermKey}.${"singular" | "plural"}`;
type TOptions = { case?: "lower" | "upper" | "title" };

function applyCase(s: string, c?: TOptions["case"]): string {
  if (c === "lower") return s.toLowerCase();
  if (c === "upper") return s.toUpperCase();
  if (c === "title") return s.replace(/\b\w/g, (m) => m.toUpperCase());
  return s;
}

/**
 * Create a translator for a tenant's terminology.
 *   t("entity.plural") → "Patients"
 *   t("deal.singular", { case: "lower" }) → "treatment plan"
 *   t.action("add", "deal") → "Add Treatment Plan"
 */
export function createTranslator(terms: Terminology) {
  const t = (path: TermPath, opts?: TOptions): string => {
    const [key, form] = path.split(".") as [TermKey, "singular" | "plural"];
    return applyCase(terms[key]?.[form] ?? key, opts?.case);
  };
  const ACTIONS = { add: "Add", new: "New", edit: "Edit", delete: "Delete", view: "View", all: "All" } as const;
  t.action = (verb: keyof typeof ACTIONS, key: TermKey, plural = false) =>
    `${ACTIONS[verb]} ${terms[key][plural ? "plural" : "singular"]}`;
  t.empty = (key: TermKey) => `No ${terms[key].plural.toLowerCase()} yet`;
  return t;
}
export type Translator = ReturnType<typeof createTranslator>;
