import { healthRepository } from "@/server/repositories/health.repository";

const STALE_MS = 10 * 60_000;
const started = Date.now();

export type Health = {
  status: "ok" | "degraded" | "down";
  checks: { database: "ok" | "down"; queues?: { email: number; webhooks: number } };
  uptimeSeconds: number;
  version: string;
};

/**
 * Liveness + readiness for load balancers and uptime monitors (docs/06). "down" = the database is
 * unreachable (503). "degraded" = mail or webhooks waiting more than 10 minutes past their time,
 * which almost always means the cron is not calling /api/cron/webhooks.
 */
export const HealthService = {
  async check(now = new Date(), detailed = false): Promise<Health> {
    const base = { uptimeSeconds: Math.round((Date.now() - started) / 1000), version: process.env.APP_VERSION ?? "dev" };
    try {
      await healthRepository.ping();
    } catch {
      return { status: "down", checks: { database: "down" }, ...base };
    }
    const queues = await healthRepository.backlog(new Date(now.getTime() - STALE_MS));
    const status = queues.email + queues.webhooks > 0 ? "degraded" : "ok";
    return { status, checks: { database: "ok", ...(detailed ? { queues } : {}) }, ...base };
  },
};
