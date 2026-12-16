/**
 * Transactional email rendering (docs/02 §6c). Pure functions: no I/O, safe to unit-test.
 * Every dynamic value is HTML-escaped; links are only ever built from the app's own base URL.
 */

export type EmailContent = { subject: string; html: string; text: string };

export type EmailBlock = {
  /** Small grey line above the heading, usually the workspace name. */
  eyebrow?: string;
  heading: string;
  /** Plain-text paragraphs (escaped; newlines kept). */
  paragraphs?: string[];
  /** Label/value rows, e.g. due date, assignee. */
  facts?: Array<[string, string]>;
  /** Optional small headings above the facts / the table (digests). */
  factsTitle?: string;
  tableTitle?: string;
  /** A muted line under the table, e.g. "and 4 more". */
  tableNote?: string;
  /** A simple table (invoice lines). The first column is left-aligned, the rest right. */
  table?: { head: string[]; rows: string[][]; foot?: string[][] };
  cta?: { label: string; url: string };
  /** Why the person got this email / how to stop it. */
  footer?: string;
};

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);

/** Header/subject safe: no CR/LF (header injection), trimmed, capped. */
export const oneLine = (s: string, max = 200) => s.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);

/** The public base URL for links in emails. AUTH_URL wins, then NEXT_PUBLIC_APP_URL. */
export function appBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = env.AUTH_URL || env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export const appLink = (path: string, base = appBaseUrl()) => `${base}${path.startsWith("/") ? path : `/${path}`}`;

const C = { bg: "#F4F4F5", card: "#FFFFFF", text: "#18181B", muted: "#71717A", line: "#E4E4E7", accent: "#3F6212", btn: "#A3E635" };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif";

const para = (p: string) =>
  `<p style="margin:0 0 14px;font-size:15px;line-height:22px;color:${C.text}">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`;

export function renderEmail(subject: string, b: EmailBlock): EmailContent {
  const parts: string[] = [];
  if (b.eyebrow) parts.push(`<p style="margin:0 0 6px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:${C.muted}">${escapeHtml(b.eyebrow)}</p>`);
  parts.push(`<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:${C.text}">${escapeHtml(b.heading)}</h1>`);
  for (const p of b.paragraphs ?? []) parts.push(para(p));
  const sub = (t: string) => `<h2 style="margin:18px 0 6px;font-size:13px;letter-spacing:.03em;text-transform:uppercase;color:${C.muted}">${escapeHtml(t)}</h2>`;
  if (b.facts?.length) {
    if (b.factsTitle) parts.push(sub(b.factsTitle));
    parts.push(
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;font-size:14px">${b.facts
        .map(([k, v]) => `<tr><td style="padding:3px 16px 3px 0;color:${C.muted};vertical-align:top">${escapeHtml(k)}</td><td style="padding:3px 0;color:${C.text}">${escapeHtml(v)}</td></tr>`)
        .join("")}</table>`,
    );
  }
  if (b.table) {
    if (b.tableTitle) parts.push(sub(b.tableTitle));
    // First column left (descriptions), the rest right (numbers).
    const cell = (v: string, i: number, tag: "td" | "th", extra = "") =>
      `<${tag} style="padding:8px 6px;border-bottom:1px solid ${C.line};text-align:${i === 0 ? "left" : "right"};${extra}">${escapeHtml(v)}</${tag}>`;
    parts.push(
      `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 18px;font-size:14px;border-collapse:collapse;color:${C.text}">` +
        `<tr>${b.table.head.map((h, i) => cell(h, i, "th", `color:${C.muted};font-weight:600;font-size:12px`)).join("")}</tr>` +
        b.table.rows.map((r) => `<tr>${r.map((v, i) => cell(v, i, "td")).join("")}</tr>`).join("") +
        (b.table.foot ?? []).map((r) => `<tr>${r.map((v, i) => cell(v, i, "td", "font-weight:600;border-bottom:0")).join("")}</tr>`).join("") +
        `</table>`,
    );
    if (b.tableNote) parts.push(`<p style="margin:-10px 0 18px;font-size:13px;color:${C.muted}">${escapeHtml(b.tableNote)}</p>`);
  }
  if (b.cta) {
    parts.push(
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px"><tr><td style="border-radius:8px;background:${C.btn}">` +
        `<a href="${escapeHtml(b.cta.url)}" style="display:inline-block;padding:11px 18px;font-size:15px;font-weight:600;color:#0A0A0B;text-decoration:none">${escapeHtml(b.cta.label)}</a>` +
        `</td></tr></table>` +
        `<p style="margin:0 0 14px;font-size:12px;line-height:18px;color:${C.muted}">Or open: <a href="${escapeHtml(b.cta.url)}" style="color:${C.accent};word-break:break-all">${escapeHtml(b.cta.url)}</a></p>`,
    );
  }
  const footer = b.footer ? `<p style="margin:16px 0 0;font-size:12px;line-height:18px;color:${C.muted}">${escapeHtml(b.footer)}</p>` : "";
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(oneLine(subject))}</title></head>` +
    `<body style="margin:0;padding:0;background:${C.bg};font-family:${FONT}">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:28px 12px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${C.card};border:1px solid ${C.line};border-radius:12px"><tr><td style="padding:28px 28px 24px">` +
    parts.join("") +
    `</td></tr></table>${footer ? `<table role="presentation" width="100%" style="max-width:560px"><tr><td style="padding:0 8px">${footer}</td></tr></table>` : ""}` +
    `<p style="margin:14px 0 0;font-size:11px;color:${C.muted}">Sent by NicheFlow</p>` +
    `</td></tr></table></body></html>`;

  const text = [
    b.eyebrow,
    b.heading,
    "",
    ...(b.paragraphs ?? []).flatMap((p) => [p, ""]),
    ...(b.facts?.length && b.factsTitle ? [b.factsTitle.toUpperCase()] : []),
    ...(b.facts ?? []).map(([k, v]) => `${k}: ${v}`),
    ...(b.facts?.length ? [""] : []),
    ...(b.table
      ? [...(b.tableTitle ? [b.tableTitle.toUpperCase()] : []), b.table.head.join(" | "), ...b.table.rows.map((r) => r.join(" | ")), ...(b.table.foot ?? []).map((r) => r.filter(Boolean).join(" ")), ...(b.tableNote ? [b.tableNote] : []), ""]
      : []),
    ...(b.cta ? [`${b.cta.label}: ${b.cta.url}`, ""] : []),
    ...(b.footer ? ["--", b.footer] : []),
  ]
    .filter((l): l is string => l !== undefined)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { subject: oneLine(subject), html, text };
}

/** Basic RFC-5321-ish check used before queueing (the form schema is stricter). */
export const isEmailAddress = (s: string) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/.test(s) && s.length <= 254;
