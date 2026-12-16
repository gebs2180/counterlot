/**
 * The mailers request code and jobs use, one set per isolate and configuration:
 * - `getMailer`: for all mail. Counts sends per day, warns at EMAIL_DAILY_ALERT_AT and alerts on failed sends.
 * - `getAlertContext`: for alerts outside the jobs (request errors), on the plain mailer.
 */
import type { Database } from "../db/client.server";
import { type AlertContext, withEmailMonitoring } from "./alerts.server";
import type { AppConfig } from "./config.server";
import { createMailer, type Mailer } from "./email.server";
import { site } from "./site";

const plain = new WeakMap<AppConfig, Mailer>();
const monitored = new WeakMap<AppConfig, Mailer>();

export function getAlertContext(app: { config: AppConfig; db: Database }): AlertContext {
  let mailer = plain.get(app.config);
  if (!mailer) {
    mailer = createMailer(app.config, site.name);
    plain.set(app.config, mailer);
  }
  return { db: app.db, mailer, config: app.config };
}

export function getMailer(app: { config: AppConfig; db: Database }): Mailer {
  let mailer = monitored.get(app.config);
  if (!mailer) {
    mailer = withEmailMonitoring(getAlertContext(app), app.config.emailDailyAlertAt);
    monitored.set(app.config, mailer);
  }
  return mailer;
}
