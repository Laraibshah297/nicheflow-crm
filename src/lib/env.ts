/**
 * Start-up configuration check (see `src/instrumentation.ts` and docs/06 §launch checklist).
 * Pure: takes the environment, returns problems. `errors` stop a production server from starting;
 * `warnings` are logged once. Never echo secret values back, only the variable names.
 */
export type EnvReport = { errors: string[]; warnings: string[] };

const PLACEHOLDERS = new Set(["", "replace-me", "changeme", "change-me", "secret", "password"]);
const isPlaceholder = (v: string | undefined) => PLACEHOLDERS.has((v ?? "").trim().toLowerCase());
const truthy = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

export function checkEnv(env: Record<string, string | undefined>, production = env.NODE_ENV === "production"): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!env.DATABASE_URL || !/^postgres(ql)?:\/\//.test(env.DATABASE_URL)) errors.push("DATABASE_URL must be a postgresql:// connection string.");

  if (isPlaceholder(env.AUTH_SECRET)) errors.push("AUTH_SECRET is not set (openssl rand -base64 32).");
  else if ((env.AUTH_SECRET ?? "").length < 32) errors.push("AUTH_SECRET must be at least 32 characters (openssl rand -base64 32).");

  const key = isPlaceholder(env.ENCRYPTION_KEY) ? Buffer.alloc(0) : Buffer.from(env.ENCRYPTION_KEY ?? "", "base64");
  if (key.length !== 32) errors.push("ENCRYPTION_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32).");

  if (isPlaceholder(env.CRON_SECRET)) errors.push("CRON_SECRET is not set: scheduled jobs (reminders, webhooks, email) could not run.");
  else if ((env.CRON_SECRET ?? "").length < 24) warnings.push("CRON_SECRET is short; use at least 24 random characters (openssl rand -hex 24).");

  const publicUrl = env.AUTH_URL || env.NEXT_PUBLIC_APP_URL;
  if (!publicUrl) {
    (production ? errors : warnings).push("Set AUTH_URL (or NEXT_PUBLIC_APP_URL) to the public address: links in emails use it.");
  } else {
    let url: URL | null = null;
    try {
      url = new URL(publicUrl);
    } catch {
      errors.push("AUTH_URL / NEXT_PUBLIC_APP_URL is not a valid URL.");
    }
    if (url && production && url.protocol !== "https:" && !isLocal(url.hostname)) warnings.push("The public URL is not https: sign-in cookies and links should use https.");
  }
  if (production && !env.AUTH_URL && !truthy(env.AUTH_TRUST_HOST)) errors.push("Set AUTH_URL to the public address, or AUTH_TRUST_HOST=true behind a trusted proxy.");

  if (production && truthy(env.WEBHOOK_ALLOW_PRIVATE_URLS)) warnings.push("WEBHOOK_ALLOW_PRIVATE_URLS is on: webhooks may reach private networks. Turn it off in production.");

  const transport = env.EMAIL_TRANSPORT ?? (env.SMTP_URL ? "smtp" : "log");
  if (transport === "smtp" && !env.SMTP_URL) errors.push("EMAIL_TRANSPORT is smtp but SMTP_URL is not set.");
  if (production && transport !== "smtp") warnings.push("No SMTP_URL: email (invites, password resets, reminders) is only written to the log.");
  if (production && transport === "smtp" && !env.EMAIL_FROM) warnings.push("EMAIL_FROM is not set; use an address on a domain with SPF/DKIM set up.");

  if (production && env.RATE_LIMIT_STORE === "memory") warnings.push("RATE_LIMIT_STORE=memory keeps limits per process; remove it when running more than one instance.");
  if (Boolean(env.AUTH_GOOGLE_ID) !== Boolean(env.AUTH_GOOGLE_SECRET)) warnings.push("Google sign-in needs both AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET.");

  if (production && (!env.SUPPORT_EMAIL || !env.LEGAL_COMPANY_NAME)) {
    warnings.push("Set SUPPORT_EMAIL and LEGAL_COMPANY_NAME: the Terms, Privacy Policy and footer show placeholders until you do.");
  }

  if (production && !(env.PLATFORM_ADMIN_EMAILS ?? "").trim()) {
    warnings.push("PLATFORM_ADMIN_EMAILS is empty: nobody can open /admin to change a workspace's plan after a payment.");
  }

  return { errors, warnings };
}

const isLocal = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "::1";
