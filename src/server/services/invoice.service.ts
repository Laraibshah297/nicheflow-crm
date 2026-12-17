import type { InvoiceKind, InvoiceStatus } from "@prisma/client";
import { canMove, FIRST_NUMBER, INVOICE_PREFIX, INVOICE_STATUS_LABEL, invoiceTotals, lineCents, QUOTE_RESPONDABLE, type LineItem } from "@/lib/invoices";
import { formatMoney } from "@/lib/format";
import { can, ForbiddenError } from "@/lib/rbac";
import { addDaysIso, todayIn } from "@/lib/time";
import { allDayInstant } from "@/lib/tasks";
import { invoiceInputSchema, invoiceStatusSchema, quoteResponseSchema, sendInvoiceSchema, type InvoiceInput, type SendInvoiceInput } from "@/lib/validation/invoices";
import { decryptSecret, encryptSecret, newToken, sha256Hex } from "@/lib/crypto";
import { tenantProviders } from "@/server/payments/config";
import { providerSupports } from "@/lib/payments";
import { appLink, renderEmail } from "@/lib/email";
import type { NicheKey, Terminology } from "@/types/blueprint";
import { memberRepository } from "@/server/repositories/member.repository";
import { emailRepository } from "@/server/repositories/email.repository";
import { notificationRepository } from "@/server/repositories/notification.repository";
import { activityRepository } from "@/server/repositories/activity.repository";
import { dealRepository } from "@/server/repositories/deal.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { invoiceRepository, type InvoiceRow } from "@/server/repositories/invoice.repository";
import { paymentRepository } from "@/server/repositories/payment.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { AuditService, diff } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { ownerScope } from "./visibility";
import { NotificationService } from "./notification.service";
import { RateLimiter } from "./rate-limit.service";
import { toJson, WebhookService } from "./webhook.service";

const tz = (ctx: ServiceContext) => ctx.timezone ?? "UTC";
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const money = (n: number) => n.toFixed(2);

function lines(raw: unknown): (LineItem & { amount: number })[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((l) => {
    if (!l || typeof l !== "object") return [];
    const o = l as Record<string, unknown>;
    const item = { description: String(o.description ?? ""), quantity: Number(o.quantity ?? 0), unitPrice: Number(o.unitPrice ?? 0) };
    return [{ ...item, amount: lineCents(item) / 100 }];
  });
}

function view(i: InvoiceRow) {
  return {
    id: i.id,
    kind: i.kind,
    number: i.number,
    status: i.status,
    currency: i.currency,
    lineItems: lines(i.lineItems),
    taxRate: Number(i.taxRate),
    subtotal: Number(i.subtotal),
    tax: Number(i.tax),
    total: Number(i.total),
    issuedAt: day(i.issuedAt) as string,
    dueAt: day(i.dueAt),
    sentAt: i.sentAt?.toISOString() ?? null,
    paidAt: i.paidAt?.toISOString() ?? null,
    /** First time the client opened the share link. */
    viewedAt: i.viewedAt?.toISOString() ?? null,
    shared: i.shareTokenHash !== null,
    /** Client's answer on the share page (quotes). */
    response: i.respondedAt ? { at: i.respondedAt.toISOString(), name: i.respondedName ?? "", note: i.responseNote } : null,
    notes: i.notes,
    sourceQuoteId: i.sourceQuoteId,
    entity: { id: i.entity.id, name: i.entity.name, email: i.entity.email, phone: i.entity.phone },
    deal: i.deal ? { id: i.deal.id, title: i.deal.title, pipelineKey: i.deal.pipeline.key } : null,
  };
}
export type InvoiceView = ReturnType<typeof view>;

/** Public shape in webhook payloads and the REST API (amounts as decimal strings). */
export function invoicePayload(i: InvoiceRow) {
  return {
    invoice: {
      id: i.id, kind: i.kind, number: i.number, status: i.status, currency: i.currency,
      subtotal: money(Number(i.subtotal)), tax: money(Number(i.tax)), total: money(Number(i.total)), taxRate: money(Number(i.taxRate)),
      lineItems: lines(i.lineItems).map((l) => ({ ...l, amount: money(l.amount) })),
      issuedAt: day(i.issuedAt), dueAt: day(i.dueAt), sentAt: i.sentAt?.toISOString() ?? null, paidAt: i.paidAt?.toISOString() ?? null,
    },
    // ownerId: who looks after the record (membership id) — also where automation tasks go.
    entity: { id: i.entity.id, name: i.entity.name, email: i.entity.email, phone: i.entity.phone, ownerId: i.entity.ownerId },
    deal: i.deal ? { id: i.deal.id, title: i.deal.title } : null,
  };
}

export const sharePath = (token: string) => `/share/invoices/${token}`;
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;

/** A quote's "valid until" is an all-day date; it lapses after that day ends in the workspace zone. */
export function quoteExpired(dueAt: Date | null, zone: string, now = new Date()) {
  const last = day(dueAt);
  return last !== null && todayIn(zone, now) > last;
}

/** Existing share token, or a new one (stored as hash + encrypted copy). */
async function ensureShareToken(tx: Tx, ctx: ServiceContext, i: InvoiceRow): Promise<string> {
  if (i.shareTokenEnc) {
    try {
      return decryptSecret(i.shareTokenEnc);
    } catch {
      const token = newToken();
      await invoiceRepository.replaceShareToken(tx, ctx.tenantId, i.id, sha256Hex(token), encryptSecret(token));
      return token;
    }
  }
  const token = newToken();
  if (await invoiceRepository.setShareToken(tx, ctx.tenantId, i.id, sha256Hex(token), encryptSecret(token))) return token;
  const again = await invoiceRepository.findById(ctx.tenantId, i.id, tx); // a concurrent request won
  return again?.shareTokenEnc ? decryptSecret(again.shareTokenEnc) : token;
}

const longDate = (d: Date | null) => (d ? new Intl.DateTimeFormat("en", { timeZone: "UTC", dateStyle: "long" }).format(d) : null);

function invoiceEmail(i: InvoiceRow, title: string, workspace: string, sender: string, message: string | undefined, url: string, zone: string, payOnline: boolean) {
  const money = (n: number) => formatMoney(n, { currency: i.currency, timezone: zone }, 2);
  const facts: Array<[string, string]> = [["Total", money(Number(i.total))]];
  const due = longDate(i.dueAt);
  if (due) facts.push([i.kind === "QUOTE" ? "Valid until" : "Due", due]);
  if (i.deal) facts.push(["Reference", i.deal.title]);
  return renderEmail(`${title} ${i.number} from ${workspace}`, {
    eyebrow: workspace,
    heading: `${title} ${i.number}`,
    paragraphs: [
      `Hi ${i.entity.name},`,
      ...(message ? [message] : [`${sender} sent you ${title.toLowerCase()} ${i.number}.`]),
      ...(payOnline ? [`You can pay it online from the link below.`] : []),
    ],
    facts,
    table: {
      head: ["Description", "Qty", "Amount"],
      rows: lines(i.lineItems).map((l) => [l.description, String(l.quantity), money(l.amount)]),
      foot: [
        ["Subtotal", "", money(Number(i.subtotal))],
        ...(Number(i.tax) ? [[`Tax (${Number(i.taxRate)}%)`, "", money(Number(i.tax))]] : []),
        ["Total", "", money(Number(i.total))],
      ],
    },
    cta: { label: i.kind === "QUOTE" ? `View and accept ${title.toLowerCase()}` : payOnline ? `View and pay ${title.toLowerCase()}` : `View ${title.toLowerCase()}`, url },
    footer: `Reply to this email to reach ${sender} at ${workspace}.`,
  });
}

const label = (ctx: ServiceContext, kind: InvoiceKind) => (kind === "QUOTE" ? ctx.terminology.quote.singular : ctx.terminology.invoice.singular);

/** Validate the record + deal (same tenant, visible to the actor, consistent). */
async function resolveRecord(tx: Tx, ctx: ServiceContext, entityId: string, dealId?: string) {
  const scope = await ownerScope(ctx);
  const entity = await entityRepository.findById(ctx.tenantId, entityId, tx);
  if (!entity || (scope && entity.ownerId !== scope)) throw new NotFoundError(ctx.terminology.entity.singular);
  if (!dealId) return { entityId: entity.id, dealId: null };
  const deal = await dealRepository.findById(ctx.tenantId, dealId, tx);
  if (!deal) throw new NotFoundError(ctx.terminology.deal.singular);
  if (deal.entityId !== entity.id) throw new ValidationError(`That ${ctx.terminology.deal.singular.toLowerCase()} belongs to another ${ctx.terminology.entity.singular.toLowerCase()}.`);
  return { entityId: entity.id, dealId: deal.id };
}

async function nextNumber(tx: Tx, tenantId: string, kind: InvoiceKind) {
  await invoiceRepository.lock(tx, tenantId, kind);
  const max = await invoiceRepository.maxNumber(tx, tenantId, kind);
  return `${INVOICE_PREFIX[kind]}${Math.max((max ?? 0) + 1, FIRST_NUMBER)}`;
}

function fields(raw: InvoiceInput) {
  const input = invoiceInputSchema.parse(raw);
  const totals = invoiceTotals(input.lineItems, input.taxRate);
  return {
    input,
    data: {
      lineItems: toJson(input.lineItems),
      taxRate: input.taxRate,
      ...totals,
      issuedAt: allDayInstant(input.issuedAt),
      dueAt: input.dueAt ? allDayInstant(input.dueAt) : null,
      notes: input.notes || null,
    },
  };
}

const auditable = (i: InvoiceRow) => ({
  entityId: i.entityId, dealId: i.dealId, status: i.status, total: money(Number(i.total)), taxRate: money(Number(i.taxRate)),
  issuedAt: day(i.issuedAt), dueAt: day(i.dueAt), lines: lines(i.lineItems).length, notes: i.notes,
});

export const InvoiceService = {
  /** List page: one kind, optional status filter, plus per-status counts and sums. */
  async list(ctx: ServiceContext, p: { kind?: string; status?: string; entityId?: string }) {
    const kind: InvoiceKind = p.kind === "QUOTE" || p.kind === "quotes" ? "QUOTE" : "INVOICE";
    const status = p.status && p.status in INVOICE_STATUS_LABEL ? (p.status as InvoiceStatus) : undefined;
    const scope = await ownerScope(ctx);
    const [rows, summary] = await Promise.all([
      invoiceRepository.list(ctx.tenantId, { kind, statuses: status ? [status] : undefined, entityId: p.entityId, scope, limit: 200 }),
      invoiceRepository.summary(ctx.tenantId, { kind, entityId: p.entityId, scope }),
    ]);
    const byStatus = Object.fromEntries(summary.map((s) => [s.status, { count: s._count._all, total: Number(s._sum.total ?? 0) }])) as Partial<Record<InvoiceStatus, { count: number; total: number }>>;
    return { kind, status: status ?? null, items: rows.map(view), byStatus };
  },

  /** REST: cursor-paged. */
  async listFor(ctx: ServiceContext, p: { kind?: InvoiceKind; statuses?: InvoiceStatus[]; entityId?: string; dealId?: string; cursor?: string; limit: number }) {
    const rows = await invoiceRepository.list(ctx.tenantId, { ...p, scope: await ownerScope(ctx), limit: p.limit + 1 });
    const page = rows.slice(0, p.limit);
    return { items: page.map(invoicePayload), nextCursor: rows.length > p.limit ? page[page.length - 1]?.id : null };
  },

  async detail(ctx: ServiceContext, id: string) {
    const i = await invoiceRepository.findById(ctx.tenantId, id, undefined, await ownerScope(ctx));
    if (!i) return null;
    const converted = i.kind === "QUOTE" ? await invoiceRepository.fromQuote(ctx.tenantId, i.id) : null;
    const source = i.sourceQuoteId ? await invoiceRepository.findById(ctx.tenantId, i.sourceQuoteId) : null;
    return { ...view(i), convertedTo: converted, sourceQuote: source ? { id: source.id, number: source.number } : null };
  },

  async detailPayload(ctx: ServiceContext, id: string) {
    const i = await invoiceRepository.findById(ctx.tenantId, id, undefined, await ownerScope(ctx));
    return i ? invoicePayload(i) : null;
  },

  async create(ctx: ServiceContext, raw: InvoiceInput) {
    if (!can(ctx.role, "records.write")) throw new ForbiddenError();
    const { input, data } = fields(raw);
    return withTransaction(async (tx) => {
      const links = await resolveRecord(tx, ctx, input.entityId, input.dealId || undefined);
      const number = await nextNumber(tx, ctx.tenantId, input.kind);
      const inv = await invoiceRepository.create(tx, ctx.tenantId, {
        ...data, ...links, kind: input.kind, number, status: "DRAFT", currency: await invoiceRepository.currency(tx, ctx.tenantId),
      });
      await activityRepository.create(tx, ctx.tenantId, {
        type: "SYSTEM", entityId: inv.entityId, dealId: inv.dealId, authorId: ctx.membershipId,
        body: `${label(ctx, inv.kind)} ${inv.number} drafted · ${formatMoney(data.total, { currency: inv.currency, timezone: tz(ctx) }, 2)}`,
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: inv.kind === "QUOTE" ? "Quote" : "Invoice", resourceId: inv.id });
      return view(inv);
    });
  },

  /** Drafts only; the kind and number never change. */
  async update(ctx: ServiceContext, id: string, raw: InvoiceInput) {
    if (!can(ctx.role, "records.write")) throw new ForbiddenError();
    const scope = await ownerScope(ctx);
    const { input, data } = fields(raw);
    return withTransaction(async (tx) => {
      const before = await invoiceRepository.findById(ctx.tenantId, id, tx, scope);
      if (!before) throw new NotFoundError("Invoice");
      if (before.status !== "DRAFT") throw new ValidationError(`Only drafts can be edited. This ${label(ctx, before.kind).toLowerCase()} is ${INVOICE_STATUS_LABEL[before.status].toLowerCase()}.`);
      const links = await resolveRecord(tx, ctx, input.entityId, input.dealId || undefined);
      const after = await invoiceRepository.update(tx, ctx.tenantId, id, { ...data, ...links }, "DRAFT");
      if (!after) throw new ValidationError("This document changed while you were editing. Reload and try again.");
      const changes = diff(auditable(before), auditable(after));
      if (Object.keys(changes).length) await AuditService.record(tx, ctx, { action: "update", resourceType: before.kind === "QUOTE" ? "Quote" : "Invoice", resourceId: id, changes });
      return view(after);
    });
  },

  /**
   * DRAFT → SENT → ACCEPTED (quote) or PAID (invoice); VOID from any open state. Paying and voiding
   * need `invoices.settle` (Manager+). PAID emits `invoice.paid`.
   */
  async setStatus(ctx: ServiceContext, raw: { id: string; status: string }) {
    const { id, status } = invoiceStatusSchema.parse(raw);
    if ((status === "PAID" || status === "VOID") && !can(ctx.role, "invoices.settle")) throw new ForbiddenError("Only managers can mark documents paid or void.");
    if (!can(ctx.role, "records.write")) throw new ForbiddenError();
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const before = await invoiceRepository.findById(ctx.tenantId, id, tx, scope);
      if (!before) throw new NotFoundError("Invoice");
      if (before.status === status) return view(before);
      if (!canMove(before.kind, before.status, status)) {
        throw new ValidationError(`A ${INVOICE_STATUS_LABEL[before.status].toLowerCase()} ${label(ctx, before.kind).toLowerCase()} can't be marked ${INVOICE_STATUS_LABEL[status].toLowerCase()}.`);
      }
      const now = new Date();
      const after = await invoiceRepository.update(
        tx, ctx.tenantId, id,
        { status, ...(status === "SENT" ? { sentAt: now } : {}), ...(status === "PAID" ? { paidAt: now } : {}) },
        before.status,
      );
      if (!after) throw new ValidationError("This document changed meanwhile. Reload and try again.");
      const amount = formatMoney(Number(after.total), { currency: after.currency, timezone: tz(ctx) }, 2);
      await activityRepository.create(tx, ctx.tenantId, {
        type: "SYSTEM", entityId: after.entityId, dealId: after.dealId, authorId: ctx.membershipId,
        body: `${label(ctx, after.kind)} ${after.number} marked ${INVOICE_STATUS_LABEL[status].toLowerCase()} · ${amount}`,
      });
      await AuditService.record(tx, ctx, {
        action: "update", resourceType: after.kind === "QUOTE" ? "Quote" : "Invoice", resourceId: id,
        changes: { status: { from: before.status, to: status } },
      });
      if (status === "PAID") await WebhookService.emit(tx, ctx, "invoice.paid", invoicePayload(after));
      if (after.kind === "QUOTE" && (status === "ACCEPTED" || status === "DECLINED")) {
        await WebhookService.emit(tx, ctx, status === "ACCEPTED" ? "quote.accepted" : "quote.declined", { ...invoicePayload(after), response: { source: "staff" } });
      }
      return view(after);
    });
  },

  /** Copyable public link (`/share/invoices/<token>`), created on first use. */
  async shareLink(ctx: ServiceContext, id: string) {
    if (!can(ctx.role, "records.write")) throw new ForbiddenError();
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const i = await invoiceRepository.findById(ctx.tenantId, id, tx, scope);
      if (!i) throw new NotFoundError("Invoice");
      if (i.status === "VOID") throw new ValidationError(`A void ${label(ctx, i.kind).toLowerCase()} can't be shared.`);
      const fresh = !i.shareTokenHash;
      const token = await ensureShareToken(tx, ctx, i);
      if (fresh) await AuditService.record(tx, ctx, { action: "share", resourceType: i.kind === "QUOTE" ? "Quote" : "Invoice", resourceId: i.id });
      return { url: appLink(sharePath(token)) };
    });
  },

  /**
   * Email the document with its share link (queued in the outbox, sent after the response). A draft
   * becomes SENT; anything already sent just gets `sentAt` refreshed. Void documents can't be sent.
   */
  async send(ctx: ServiceContext, raw: SendInvoiceInput) {
    const input = sendInvoiceSchema.parse(raw);
    if (!can(ctx.role, "records.write")) throw new ForbiddenError();
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const before = await invoiceRepository.findById(ctx.tenantId, input.id, tx, scope);
      if (!before) throw new NotFoundError("Invoice");
      const title = label(ctx, before.kind);
      if (before.status === "VOID") throw new ValidationError(`A void ${title.toLowerCase()} can't be sent.`);
      const to = input.to || before.entity.email?.toLowerCase() || "";
      if (!to) throw new ValidationError(`${before.entity.name} has no email address. Type one to send to.`);
      const sender = await notificationRepository.recipient(tx, ctx.tenantId, ctx.membershipId);
      if (!sender) throw new ForbiddenError();

      const token = await ensureShareToken(tx, ctx, before);
      const now = new Date();
      const after = await invoiceRepository.update(tx, ctx.tenantId, before.id, { sentAt: now, ...(before.status === "DRAFT" ? { status: "SENT" } : {}) }, before.status);
      if (!after) throw new ValidationError("This document changed meanwhile. Reload and try again.");

      const payOnline = after.kind === "INVOICE" && ["SENT", "OVERDUE"].includes(after.status) && Number(after.total) > 0
        && tenantProviders((await paymentRepository.paymentConfig(ctx.tenantId))?.paymentConfig).some((p) => providerSupports(p, after.currency));
      const content = invoiceEmail(after, title, sender.tenant.name, sender.user.name ?? sender.user.email, input.message || undefined, appLink(sharePath(token)), tz(ctx), payOnline);
      await emailRepository.enqueue(tx, ctx.tenantId, { kind: "invoice.sent", to, replyTo: sender.user.email, ...content });
      await activityRepository.create(tx, ctx.tenantId, {
        type: "EMAIL", entityId: after.entityId, dealId: after.dealId, authorId: ctx.membershipId,
        body: `${title} ${after.number} emailed to ${to}`,
      });
      await AuditService.record(tx, ctx, {
        action: "send", resourceType: after.kind === "QUOTE" ? "Quote" : "Invoice", resourceId: after.id,
        changes: { to, ...(before.status !== after.status ? { status: { from: before.status, to: after.status } } : {}) },
      });
      return { ...view(after), to };
    });
  },

  /** Public share page. Records the first view. Returns null for unknown tokens. */
  async publicView(token: string, now = new Date()) {
    if (!SHARE_TOKEN_RE.test(token)) return null;
    const i = await invoiceRepository.findByShareHash(sha256Hex(token));
    if (!i) return null;
    if (!i.viewedAt) await invoiceRepository.markViewed(i.tenantId, i.id, now);
    const terms = i.tenant.terminology as unknown as Terminology;
    return {
      invoice: view(i),
      workspace: { name: i.tenant.name, timezone: i.tenant.timezone },
      title: i.kind === "QUOTE" ? terms.quote.singular : terms.invoice.singular,
      /** The client can accept/decline here (open quote, still valid). */
      canRespond: i.kind === "QUOTE" && QUOTE_RESPONDABLE.includes(i.status) && !quoteExpired(i.dueAt, i.tenant.timezone, now),
      expired: i.kind === "QUOTE" && QUOTE_RESPONDABLE.includes(i.status) && quoteExpired(i.dueAt, i.tenant.timezone, now),
      /** Online payment buttons (docs/02 §6m): open invoices of workspaces that connected Stripe/PayPal. */
      payWith: i.kind === "INVOICE" && ["DRAFT", "SENT", "OVERDUE"].includes(i.status) && Number(i.total) > 0 ? tenantProviders(i.tenant.paymentConfig).filter((p) => providerSupports(p, i.currency)) : [],
    };
  },

  /**
   * The client accepts or declines a quote from its share page (no account; the link token is the
   * credential). Allowed once, from DRAFT/SENT, while the quote is still valid (its "valid until"
   * date in the workspace's time zone). Writes the timeline, an audit row without an actor,
   * `quote.accepted` / `quote.declined` (webhooks + automations) and notifies the record's owner,
   * or the workspace's owners and admins when it has none.
   */
  async respond(token: string, raw: unknown, ip: string, now = new Date()) {
    const input = quoteResponseSchema.parse(raw);
    if (!SHARE_TOKEN_RE.test(token)) throw new NotFoundError("Quote");
    if (!(await RateLimiter.hit(`quote-respond:${ip}`, 20, 60 * 60_000)).ok) throw new ValidationError("Too many attempts. Try again in an hour.");
    const found = await invoiceRepository.findByShareHash(sha256Hex(token));
    if (!found || found.kind !== "QUOTE") throw new NotFoundError("Quote");
    const zone = found.tenant.timezone;
    const terms = found.tenant.terminology as unknown as Terminology;
    const noun = terms.quote.singular;
    if (!QUOTE_RESPONDABLE.includes(found.status)) {
      throw new ValidationError(found.status === "ACCEPTED" || found.status === "DECLINED"
        ? `This ${noun.toLowerCase()} was already ${INVOICE_STATUS_LABEL[found.status].toLowerCase()}.`
        : `This ${noun.toLowerCase()} can no longer be answered online.`);
    }
    if (quoteExpired(found.dueAt, zone, now)) throw new ValidationError(`This ${noun.toLowerCase()} expired on ${day(found.dueAt)}. Ask ${found.tenant.name} for a new one.`);

    const status: "ACCEPTED" | "DECLINED" = input.decision === "accept" ? "ACCEPTED" : "DECLINED";
    const scope = { tenantId: found.tenantId, slug: found.tenant.slug, niche: found.tenant.nicheKey as NicheKey, terminology: terms, membershipId: null, timezone: zone };
    return withTransaction(async (tx) => {
      const after = await invoiceRepository.respond(tx, found.tenantId, found.id, [...QUOTE_RESPONDABLE], {
        status, respondedAt: now, respondedName: input.name, responseNote: input.note || null, ...(found.sentAt ? {} : { sentAt: now }),
      });
      if (!after) throw new ValidationError(`This ${noun.toLowerCase()} was answered meanwhile. Reload the page.`);
      const verb = status === "ACCEPTED" ? "accepted" : "declined";
      const amount = formatMoney(Number(after.total), { currency: after.currency, timezone: zone }, 2);
      await activityRepository.create(tx, after.tenantId, {
        type: "SYSTEM", entityId: after.entityId, dealId: after.dealId, authorId: null,
        body: `${noun} ${after.number} ${verb} by ${input.name} on the share page · ${amount}${input.note ? `\n“${input.note}”` : ""}`,
      });
      await AuditService.recordSystem(tx, after.tenantId, {
        action: "update", resourceType: "Quote", resourceId: after.id,
        changes: { status: { from: found.status, to: status }, respondedBy: input.name, via: "share_link" },
      });
      await WebhookService.emit(tx, scope, status === "ACCEPTED" ? "quote.accepted" : "quote.declined", {
        ...invoicePayload(after), response: { source: "client", name: input.name, note: input.note || null, at: now.toISOString() },
      });
      const owners = after.entity.ownerId
        ? [after.entity.ownerId]
        : (await memberRepository.list(after.tenantId)).filter((m) => m.role === "OWNER" || m.role === "ADMIN").map((m) => m.id);
      for (const membershipId of owners) {
        await NotificationService.notify(tx, {
          tenantId: after.tenantId, actorMembershipId: null, membershipId, type: "quote.responded",
          title: `${after.entity.name} ${verb} ${noun.toLowerCase()} ${after.number}`,
          body: input.note ? `“${input.note.slice(0, 300)}” — ${input.name}` : `Answered by ${input.name}.`,
          path: `/w/${found.tenant.slug}/invoices?tab=quotes&open=${after.id}`,
          facts: [[terms.entity.singular, after.entity.name], ["Total", amount]],
          ctaLabel: `Open ${noun.toLowerCase()}`,
        });
      }
      return { status, number: after.number };
    });
  },

  /** Accepted quote → new draft invoice (once per quote), issued today, due in 14 days. */
  async convert(ctx: ServiceContext, quoteId: string) {
    if (!can(ctx.role, "records.write")) throw new ForbiddenError();
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const q = await invoiceRepository.findById(ctx.tenantId, quoteId, tx, scope);
      if (!q || q.kind !== "QUOTE") throw new NotFoundError(ctx.terminology.quote.singular);
      if (q.status !== "ACCEPTED") throw new ValidationError(`Only accepted ${ctx.terminology.quote.plural.toLowerCase()} can be converted.`);
      await invoiceRepository.lock(tx, ctx.tenantId, "INVOICE");
      const existing = await invoiceRepository.fromQuote(ctx.tenantId, q.id, tx);
      if (existing) throw new ValidationError(`Already converted to ${existing.number}.`);
      const today = todayIn(tz(ctx));
      const number = await nextNumber(tx, ctx.tenantId, "INVOICE");
      const inv = await invoiceRepository.create(tx, ctx.tenantId, {
        kind: "INVOICE", number, status: "DRAFT", entityId: q.entityId, dealId: q.dealId, currency: q.currency,
        lineItems: toJson(lines(q.lineItems).map(({ description, quantity, unitPrice }) => ({ description, quantity, unitPrice }))),
        taxRate: q.taxRate, subtotal: q.subtotal, tax: q.tax, total: q.total,
        issuedAt: allDayInstant(today), dueAt: allDayInstant(addDaysIso(today, 14)), notes: q.notes, sourceQuoteId: q.id,
      });
      await activityRepository.create(tx, ctx.tenantId, {
        type: "SYSTEM", entityId: inv.entityId, dealId: inv.dealId, authorId: ctx.membershipId,
        body: `${label(ctx, "QUOTE")} ${q.number} converted to ${label(ctx, "INVOICE").toLowerCase()} ${inv.number}`,
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Invoice", resourceId: inv.id, changes: { sourceQuoteId: { from: null, to: q.id } } });
      return view(inv);
    });
  },

  /** Drafts only (anything sent is voided instead, keeping the number sequence auditable). */
  async remove(ctx: ServiceContext, id: string) {
    if (!can(ctx.role, "records.delete")) throw new ForbiddenError();
    return withTransaction(async (tx) => {
      const i = await invoiceRepository.findById(ctx.tenantId, id, tx);
      if (!i) throw new NotFoundError("Invoice");
      if (i.status !== "DRAFT" || !(await invoiceRepository.removeDraft(tx, ctx.tenantId, id))) {
        throw new ValidationError("Only drafts can be deleted. Void it instead.");
      }
      await AuditService.record(tx, ctx, { action: "delete", resourceType: i.kind === "QUOTE" ? "Quote" : "Invoice", resourceId: id, changes: { number: i.number } });
    });
  },

  /** Daily cron. */
  async markOverdue(now = new Date()) {
    return (await invoiceRepository.markOverdue(now)).length;
  },
};
