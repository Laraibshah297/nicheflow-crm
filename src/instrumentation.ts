import type { Instrumentation } from "next";

/** Runs once when a server instance starts: check the configuration before taking traffic. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { enforceEnv } = await import("@/lib/env-startup");
  enforceEnv();
}

/** Every unhandled server error (pages, route handlers, actions) as one structured log line. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { log, serializeError } = await import("@/lib/log");
  log.error("request failed", {
    // Path only: query strings can carry tokens (reset links, share links).
    path: request.path.split("?")[0],
    method: request.method,
    route: context.routePath,
    kind: context.routeType,
    error: serializeError(error),
  });
};
