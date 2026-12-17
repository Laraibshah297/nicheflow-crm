import { checkEnv } from "@/lib/env";
import { log } from "@/lib/log";

/** Node-only start-up gate, loaded by `register()` in src/instrumentation.ts. */
export function enforceEnv(env: NodeJS.ProcessEnv = process.env) {
  const { errors, warnings } = checkEnv(env);
  for (const w of warnings) log.warn(`config: ${w}`);
  if (errors.length === 0) return;
  for (const e of errors) log.error(`config: ${e}`);
  if (env.NODE_ENV === "production" && env.SKIP_ENV_CHECK !== "1") {
    log.error(`NicheFlow cannot start: ${errors.length} configuration problem(s). Fix them (docs/06) and restart.`);
    // Exit before taking traffic, so the orchestrator shows a failed deploy instead of 500s.
    process.exit(1);
  }
}
