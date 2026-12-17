import { PlanService } from "./plan.service";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Role } from "@/lib/rbac";
import { apiKeyRepository } from "@/server/repositories/api-key.repository";
import type { NicheKey, Terminology } from "@/types/blueprint";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { withTransaction } from "@/server/repositories/transaction";

export const MAX_API_KEYS = 10;
const KEY_RE = /^nf_live_[A-Za-z0-9_-]{32}$/;
export const hashApiKey = (raw: string) => createHash("sha256").update(raw).digest("hex");
const memberName = (m: { user: { name: string | null; email: string } } | null) => (m ? (m.user.name ?? m.user.email) : null);

export const apiKeyNameSchema = z.object({ name: z.string().trim().min(1, "Name the key").max(60) });

export type ApiContext = ServiceContext & {
  timezone: string;
  currency: string;
  workspaceName: string;
  apiKey: { id: string; name: string; prefix: string };
};

/** Workspace API keys (Settings → API, ADMIN+). Keys act as the member who created them. */
export const ApiKeyService = {
  async list(ctx: ServiceContext) {
    const rows = await apiKeyRepository.list(ctx.tenantId);
    return rows.map((k) => ({
      id: k.id, name: k.name, prefix: k.prefix, createdAt: k.createdAt.toISOString(),
      lastUsedAt: k.lastUsedAt?.toISOString() ?? null, actsAs: memberName(k.membership),
    }));
  },

  /** Returns the secret once. Only its SHA-256 and a display prefix are stored. */
  async create(ctx: ServiceContext, raw: { name: string }) {
    const { name } = apiKeyNameSchema.parse(raw);
    await PlanService.assertFeature(undefined, ctx.tenantId, "api");
    if ((await apiKeyRepository.countActive(ctx.tenantId)) >= MAX_API_KEYS) throw new ValidationError(`A workspace can have at most ${MAX_API_KEYS} active keys. Revoke one first.`);
    const key = `nf_live_${randomBytes(24).toString("base64url")}`;
    const row = await apiKeyRepository.create(ctx.tenantId, { name, prefix: key.slice(0, 12), keyHash: hashApiKey(key), membershipId: ctx.membershipId });
    await withTransaction((tx) => AuditService.record(tx, ctx, { action: "create", resourceType: "ApiKey", resourceId: row.id, changes: { name } }));
    return { id: row.id, name: row.name, prefix: row.prefix, key };
  },

  async revoke(ctx: ServiceContext, id: string) {
    if (!(await apiKeyRepository.revoke(ctx.tenantId, id))) throw new NotFoundError("API key");
    await withTransaction((tx) => AuditService.record(tx, ctx, { action: "delete", resourceType: "ApiKey", resourceId: id }));
  },

  claimIdempotency: apiKeyRepository.claimIdempotency,
  completeIdempotency: apiKeyRepository.completeIdempotency,
  releaseIdempotency: apiKeyRepository.releaseIdempotency,
  /** Daily: drop replay records past their 24 h window. */
  purgeIdempotency: async (now = new Date()) => (await apiKeyRepository.purgeIdempotency(new Date(now.getTime() - 86_400_000))).count,

  /** Bearer token → request context, using the creating member's *current* role. Null if invalid. */
  async authenticate(raw: string | null | undefined, now = new Date()): Promise<ApiContext | null> {
    if (!raw || !KEY_RE.test(raw)) return null;
    const k = await apiKeyRepository.findActiveByHash(hashApiKey(raw));
    if (!k?.membership) return null;
    void apiKeyRepository.touch(k.tenantId, k.id, now).catch(() => undefined);
    return {
      tenantId: k.tenant.id,
      slug: k.tenant.slug,
      niche: k.tenant.nicheKey as NicheKey,
      terminology: k.tenant.terminology as unknown as Terminology,
      membershipId: k.membership.id,
      role: k.membership.role as Role,
      timezone: k.tenant.timezone,
      currency: k.tenant.currency,
      workspaceName: k.tenant.name,
      apiKey: { id: k.id, name: k.name, prefix: k.prefix },
    };
  },
};
