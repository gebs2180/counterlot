/** The Worker's scheduled handler: the Cron Triggers in wrangler.jsonc `triggers` (see app/lib/jobs.server.ts). */
import { createDb } from "../app/db/client.server";
import { reportJobFailure } from "../app/lib/alerts.server";
import { getAuth } from "../app/lib/auth.server";
import { loadConfig } from "../app/lib/config.server";
import { getMailer } from "../app/lib/mailer.server";
import { type JobContext, runScheduledJobs } from "../app/lib/jobs.server";
import { log, serializeError } from "../app/lib/log.server";
import { captureError } from "../app/lib/sentry.server";

export function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
  // Set once the configuration loads, so a later failure can still be emailed to ADMIN_EMAILS. A configuration
  // that doesn't load can't send email: that shows only in the logs (config errors also fail every page).
  let app: JobContext | undefined;
  ctx.waitUntil(
    (async () => {
      const config = loadConfig(env);
      const db = createDb(env.DB);
      app = { db, config, mailer: getMailer({ config, db }), auth: getAuth({ config, db }) };
      await runScheduledJobs(app, controller.cron, controller.scheduledTime);
    })().catch(async (error: unknown) => {
      log.error("cron.failed", { cron: controller.cron, error: serializeError(error) });
      captureError(error, { phase: "cron" });
      if (app) await reportJobFailure(app, { step: "cron", error }, controller.scheduledTime);
      throw error;
    }),
  );
}
