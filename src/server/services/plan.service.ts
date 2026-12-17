import { z } from "zod";
import { FEATURE_LABELS, isPlanKey, PLAN_KEYS, TRIAL_DAYS, type PlanFeature } from "@/config/plans";
import { siteConfig } from "@/config/site";
import { appLink, renderEmail } from "@/lib/email";
import { effectivePlan, featureMessage, limitMessage, monthStart, room, type EffectivePlan, type LimitKind } from "@/lib/plan";
import { emailRepository } from "@/server/repositories/email.repository";
import { planRepository, type PlanDb } from "@/server/repositories/plan.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import { AuditService } from "./audit.service";
import { NotFoundError } from "./errors";

export class PlanLimitError extends Error {
  readonly code = "FORBIDDEN";
}

type Db = PlanDb;

const DAY = 86_400_000;
/** Plan emails: a reminder this many days before the end, and a notice once it has ended. */
export const PLAN_REMINDER_DAYS = 3;

async function resolve(db: Db, tenantId: string, now: Date): Promise<EffectivePlan> {
  const t = await planRepository.planFields(db, tenantId);
  if (!t) throw new NotFoundError("Workspace");
  return effectivePlan(t, now);
}

async function used(db: Db, tenantId: string, kind: LimitKind, now: Date) {
  if (kind === "members") {
    const s = await planRepository.seats(db, tenantId, now);
    return s.members + s.invites;
  }
  if (kind === "records") return planRepository.records(db, tenantId);
  return planRepository.bookingsSince(db, tenantId, monthStart(now));
}

/** The operator's form (admin page). */
export const setPlanSchema = z.object({
  plan: z.enum(PLAN_KEYS),
  /** YYYY-MM-DD, end of that day UTC; "" = no end date. */
  until: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"), z.literal("")]).default(""),
  trial: z.boolean().default(false),
  note: z.string().trim().max(500).default(""),
});

/**
 * Plans and limits (docs/02 §6k). Limits are checked when something is *added* (members, records,
 * bookings); paid features (API, webhooks, reminders) are switched off when the plan lacks them.
 * Nothing is ever deleted because of a plan.
 */
export const PlanService = {
  current: (tenantId: string, now = new Date(), db: Db = undefined) => resolve(db, tenantId, now),

  /** What a new workspace starts on: Pro for TRIAL_DAYS. */
  trialFields(now = new Date()) {
    return { plan: "pro", planTrial: true, planUntil: new Date(now.getTime() + TRIAL_DAYS * DAY) };
  },

  /** How many more of `kind` fit right now. */
  async room(db: Db, tenantId: string, kind: LimitKind, now = new Date()) {
    if (db) await planRepository.lockTenant(db, tenantId);
    const p = await resolve(db, tenantId, now);
    return { room: room(p.plan, kind, await used(db, tenantId, kind, now)), message: limitMessage(p.plan, kind) };
  },

  /** Throws PlanLimitError when adding `n` more of `kind` would go over the plan. */
  async assertRoom(db: Db, tenantId: string, kind: LimitKind, n = 1, now = new Date()) {
    const r = await PlanService.room(db, tenantId, kind, now);
    if (r.room < n) throw new PlanLimitError(r.message);
  },

  /** Accepting an invite: its seat was reserved, but the plan may have shrunk since. */
  async assertCanJoin(tx: Tx, tenantId: string, now = new Date()) {
    await planRepository.lockTenant(tx, tenantId);
    const p = await resolve(tx, tenantId, now);
    const { members } = await planRepository.seats(tx, tenantId, now);
    if (members >= p.plan.limits.members) throw new PlanLimitError(`${limitMessage(p.plan, "members")} Ask the workspace owner to upgrade.`);
  },

  async hasFeature(db: Db, tenantId: string, feature: PlanFeature, now = new Date()) {
    return (await resolve(db, tenantId, now)).plan.features[feature];
  },

  /** null when the plan includes `feature`, else the message to show. */
  async featureBlock(db: Db, tenantId: string, feature: PlanFeature, now = new Date()) {
    const p = await resolve(db, tenantId, now);
    return p.plan.features[feature] ? null : featureMessage(p.plan, FEATURE_LABELS[feature]);
  },

  async assertFeature(db: Db, tenantId: string, feature: PlanFeature, now = new Date()) {
    const p = await resolve(db, tenantId, now);
    if (!p.plan.features[feature]) throw new PlanLimitError(featureMessage(p.plan, FEATURE_LABELS[feature]));
  },

  /** Settings → Plan & usage. */
  async overview(tenantId: string, now = new Date()) {
    const p = await resolve(undefined, tenantId, now);
    const [seats, records, bookings] = await Promise.all([
      planRepository.seats(undefined, tenantId, now),
      planRepository.records(undefined, tenantId),
      planRepository.bookingsSince(undefined, tenantId, monthStart(now)),
    ]);
    return {
      ...p,
      usage: {
        members: { used: seats.members + seats.invites, invites: seats.invites, limit: p.plan.limits.members },
        records: { used: records, limit: p.plan.limits.records },
        bookingsPerMonth: { used: bookings, limit: p.plan.limits.bookingsPerMonth },
      },
    };
  },

  // ── Operator ──────────────────────────────────────────────────────────────
  async adminList(query = "", now = new Date()) {
    const rows = await planRepository.adminList(query);
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      slug: t.slug,
      niche: t.nicheKey,
      createdAt: t.createdAt,
      owners: t.memberships.map((m) => m.user.email),
      members: t._count.memberships,
      records: t._count.entities,
      note: t.planNote,
      trial: t.planTrial,
      ...effectivePlan(t, now),
    }));
  },

  /** Record a manual payment / plan change. Audited in the workspace (actor-less, with who did it). */
  async setPlan(operatorEmail: string, slug: string, raw: unknown) {
    const input = setPlanSchema.parse(raw);
    const t = await planRepository.bySlug(String(slug));
    if (!t) throw new NotFoundError("Workspace");
    const planUntil = input.plan === "free" || !input.until ? null : new Date(`${input.until}T23:59:59.999Z`);
    const next = { plan: input.plan, planUntil, planTrial: input.plan !== "free" && input.trial, planNote: input.note || null };
    await withTransaction(async (tx) => {
      await planRepository.setPlan(tx, t.id, next);
      await AuditService.recordSystem(tx, t.id, {
        action: "plan_change",
        resourceType: "Tenant",
        resourceId: t.id,
        changes: {
          by: operatorEmail,
          from: { plan: t.plan, until: t.planUntil?.toISOString() ?? null, trial: t.planTrial },
          to: { plan: next.plan, until: next.planUntil?.toISOString() ?? null, trial: next.planTrial },
        },
      });
    });
    return { slug: t.slug, ...next };
  },

  /**
   * Daily: remind owners PLAN_REMINDER_DAYS before a trial or paid period ends, and tell them
   * when it has ended. Each notice goes once (claim key per end date).
   */
  async runNotices(now = new Date()) {
    let reminded = 0;
    let ended = 0;
    const support = siteConfig().supportEmail;
    const ending = await planRepository.endingBetween(now, new Date(now.getTime() + PLAN_REMINDER_DAYS * DAY));
    const over = await planRepository.endingBetween(new Date(now.getTime() - 7 * DAY), now);
    for (const [list, kind] of [[ending, "ending"], [over, "ended"]] as const) {
      for (const t of list) {
        if (!isPlanKey(t.plan) || !t.planUntil) continue;
        const key = `${kind}:${t.planUntil.toISOString().slice(0, 10)}`;
        if (t.planNoticeKey === key || !(await planRepository.claimNotice(t.id, key))) continue;
        const what = t.planTrial ? `Your ${t.plan === "pro" ? "Pro" : "Business"} trial` : `Your ${t.plan === "pro" ? "Pro" : "Business"} plan`;
        const when = t.planUntil.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
        const mail = renderEmail(kind === "ending" ? `${what} for ${t.name} ends on ${when}` : `${what} for ${t.name} has ended`, {
          eyebrow: t.name,
          heading: kind === "ending" ? `${what} ends on ${when}` : `${what} has ended`,
          paragraphs:
            kind === "ending"
              ? [`After that, ${t.name} moves to the Free plan. Nothing is deleted, but reminders, the API and webhooks pause, and you can't add more than the Free limits allow.`, `To keep everything running, reply to this email or write to ${support} and we'll send an invoice.`]
              : [`${t.name} is now on the Free plan. All your data is still there. Reminders, the API and webhooks are paused until you upgrade.`, `To upgrade, reply to this email or write to ${support}.`],
          cta: { label: "See plan and usage", url: appLink(`/w/${t.slug}/settings/plan`) },
        });
        const owners = await planRepository.ownerEmails(t.id);
        await withTransaction(async (tx) => {
          for (const o of owners) await emailRepository.enqueue(tx, t.id, { kind: `plan.${kind}`, to: o.user.email, replyTo: support.includes("example.com") ? null : support, ...mail });
        });
        if (kind === "ending") reminded++;
        else ended++;
      }
    }
    return { reminded, ended };
  },
};
