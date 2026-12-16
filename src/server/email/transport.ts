import nodemailer, { type Transporter } from "nodemailer";
import { oneLine } from "@/lib/email";

/**
 * Outbound mail (docs/06 §1). `EMAIL_TRANSPORT`:
 *  - `smtp` (default when `SMTP_URL` is set): any SMTP provider (SES, Postmark, Resend, Mailgun…)
 *  - `log`  (default otherwise): prints a one-line summary and marks the mail sent — development only
 * The sender is `EMAIL_FROM`; the display name becomes "<Workspace> via NicheFlow".
 */

export type OutgoingMail = { fromName: string | null; to: string; replyTo?: string | null; subject: string; html: string; text: string };
export type MailResult = { ok: true; id: string | null } | { ok: false; error: string; permanent: boolean };
export type MailSender = (m: OutgoingMail) => Promise<MailResult>;

const DEFAULT_FROM = "NicheFlow <no-reply@nicheflow.local>";

export function emailMode(env: Record<string, string | undefined> = process.env): "smtp" | "log" {
  const v = env.EMAIL_TRANSPORT?.toLowerCase();
  if (v === "smtp" || v === "log") return v;
  return env.SMTP_URL ? "smtp" : "log";
}

/** `Name <addr>` → addr. Accepts a bare address too. */
export function fromAddress(from = process.env.EMAIL_FROM || DEFAULT_FROM): string {
  return from.match(/<([^>]+)>/)?.[1]?.trim() ?? from.trim();
}

/** Display names are quoted, so commas or angle brackets in a workspace name can't add recipients. */
/** "<Workspace> via NicheFlow"; plain "NicheFlow" for account mail that has no workspace. */
export const fromHeader = (name: string | null) => ({ name: name ? `${oneLine(name, 80).replace(/["\\]/g, "")} via NicheFlow` : "NicheFlow", address: fromAddress() });

let smtp: Transporter | null = null;
function smtpTransport(): Transporter {
  if (!smtp) {
    const url = process.env.SMTP_URL;
    if (!url) throw new Error("EMAIL_TRANSPORT=smtp needs SMTP_URL (smtp://user:pass@host:587).");
    smtp = nodemailer.createTransport(url);
  }
  return smtp;
}

let warned = false;
const logSender: MailSender = async (m) => {
  if (process.env.NODE_ENV === "production" && !warned) {
    warned = true;
    console.warn("[email] EMAIL_TRANSPORT is 'log': mail is NOT delivered. Set SMTP_URL to send real email.");
  }
  console.info(`[email] (log transport) to=${m.to} subject=${JSON.stringify(m.subject)}`);
  return { ok: true, id: null };
};

const smtpSender: MailSender = async (m) => {
  try {
    const info = await smtpTransport().sendMail({
      from: fromHeader(m.fromName),
      to: m.to,
      ...(m.replyTo ? { replyTo: m.replyTo } : {}),
      subject: oneLine(m.subject),
      html: m.html,
      text: m.text,
    });
    if (info.rejected?.length) return { ok: false, error: `Rejected: ${info.rejected.join(", ")}`, permanent: true };
    return { ok: true, id: info.messageId ?? null };
  } catch (e) {
    const code = typeof e === "object" && e && "responseCode" in e ? Number((e as { responseCode: unknown }).responseCode) : NaN;
    const msg = e instanceof Error ? e.message : "Send failed";
    // 5xx from the server is a hard bounce (bad address, policy); 4xx and network errors retry.
    return { ok: false, error: msg, permanent: code >= 500 && code < 600 };
  }
};

export function defaultMailSender(): MailSender {
  return emailMode() === "smtp" ? smtpSender : logSender;
}
