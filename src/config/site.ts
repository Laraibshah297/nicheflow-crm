/**
 * The operator's public details, used by the marketing pages, legal pages and footer. Set them in
 * the environment (docs/06 §1); the defaults are placeholders that `checkEnv` warns about.
 */
export type SiteConfig = {
  name: string;
  company: string;
  supportEmail: string;
  address: string;
  jurisdiction: string;
  legalUpdated: string;
};

export function siteConfig(env: Record<string, string | undefined> = process.env): SiteConfig {
  return {
    name: "NicheFlow",
    company: env.LEGAL_COMPANY_NAME?.trim() || "NicheFlow",
    supportEmail: env.SUPPORT_EMAIL?.trim() || "support@example.com",
    address: env.LEGAL_ADDRESS?.trim() || "",
    jurisdiction: env.LEGAL_JURISDICTION?.trim() || "the country where the operator is established",
    legalUpdated: env.LEGAL_UPDATED?.trim() || "17 December 2026",
  };
}
