/**
 * Minimal structured logger. In production each line is one JSON object (easy to ship to any log
 * drain); in development it stays readable. Never pass secrets, tokens or message bodies.
 */
type Level = "debug" | "info" | "warn" | "error";
const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function threshold(): number {
  const l = (process.env.LOG_LEVEL ?? "").toLowerCase() as Level;
  return RANK[l] ?? (process.env.NODE_ENV === "production" ? RANK.info : RANK.debug);
}

export function serializeError(e: unknown): Record<string, unknown> {
  if (e instanceof Error) return { name: e.name, message: e.message, stack: e.stack, ...("digest" in e ? { digest: String(e.digest) } : {}) };
  return { message: String(e) };
}

function write(level: Level, msg: string, data?: Record<string, unknown>) {
  if (RANK[level] < threshold()) return;
  const out = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  if (process.env.NODE_ENV === "production") out(JSON.stringify({ time: new Date().toISOString(), level, msg, ...data }));
  else out(`[${level}] ${msg}`, data ?? "");
}

export const log = {
  debug: (msg: string, data?: Record<string, unknown>) => write("debug", msg, data),
  info: (msg: string, data?: Record<string, unknown>) => write("info", msg, data),
  warn: (msg: string, data?: Record<string, unknown>) => write("warn", msg, data),
  error: (msg: string, data?: Record<string, unknown>) => write("error", msg, data),
};
