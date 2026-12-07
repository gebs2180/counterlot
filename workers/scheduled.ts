/** The Worker's scheduled handler: the Cron Triggers in wrangler.jsonc `triggers` (see app/lib/jobs.server.ts). */
import { createDb } from "../app/db/client.server";
import { getAuth } from "../app/lib/auth.server";
import { loadConfig } from "../app/lib/config.server";
import { createMailer } from "../app/lib/email.server";
import { runScheduledJobs } from "../app/lib/jobs.server";
import { log, serializeError } from "../app/lib/log.server";
import { site } from "../app/lib/site";

export function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
  ctx.waitUntil(
    (async () => {
      const config = loadConfig(env);
      const db = createDb(env.DB);
      const app = { db, config, mailer: createMailer(config, site.name), auth: getAuth({ config, db }) };
      await runScheduledJobs(app, controller.cron, controller.scheduledTime);
    })().catch((error: unknown) => {
      log.error("cron.failed", { cron: controller.cron, error: serializeError(error) });
      throw error;
    }),
  );
}
