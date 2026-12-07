/** The Worker's scheduled handler: the daily Cron Trigger in wrangler.jsonc `triggers`. */
import { createDb } from "../app/db/client.server";
import { log, serializeError } from "../app/lib/log.server";
import { runDailyJobs } from "../app/lib/retention.server";

export function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
  ctx.waitUntil(
    runDailyJobs(createDb(env.DB), controller.scheduledTime).catch((error: unknown) => {
      log.error("cron.failed", { cron: controller.cron, error: serializeError(error) });
      throw error;
    }),
  );
}
