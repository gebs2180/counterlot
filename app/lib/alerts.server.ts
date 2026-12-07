/**
 * Alerts for the scheduled jobs, through the Resend setup the app already has, to the addresses in ADMIN_EMAILS.
 *
 * - `reportJobFailure`: when the cron's draw or an email step fails. Every failure is recorded in `ops_failure`;
 *   an email goes out at most once an hour per step and drawing, since the 5-minute cron retries.
 * - `sendDailySummary`: once a day from the daily cron: drawings drawn and failures in the last 24 hours, and what
 *   is still waiting to be sent. Sent every day, so a missing summary means the cron itself stopped.
 *
 * What an alert holds: the step, the drawing id, the product and shop name, and the error's class (with Resend's
 * HTTP status). Never an entrant's name or email, and never an error message, which could quote one.
 *
 * Sentry or a Cloudflare notification would catch more (a Worker that can't start at all, Resend itself down); they
 * need a DSN or an account setting from Zach.
 */
import { and, count, desc, eq, gte, isNotNull, isNull, lt } from "drizzle-orm";

import type { Database } from "../db/client.server";
import { drawing, entry, opsFailure, shop } from "../db/schema";
import type { AppConfig } from "./config.server";
import { DAY_MS } from "./drawings";
import { EmailSendError, type Mailer } from "./email.server";
import { type EmailContent, escapeHtml } from "./emails";
import { log, serializeError } from "./log.server";
import { site } from "./site";

export type JobStep =
  "draw" | "pickup_emails" | "shop_drawn_email" | "outcome_emails" | "shop_welcome" | "retention" | "cron";

const STEP_LABEL: Record<JobStep, string> = {
  draw: "Automatic draw",
  pickup_emails: "Winners' pickup emails",
  shop_drawn_email: "Email to the shop that its drawing was drawn",
  outcome_emails: "Backup-list emails to entrants who weren't drawn",
  shop_welcome: "Shop welcome email",
  retention: "Daily deletion of expired entrant data",
  cron: "Scheduled job run",
};

/** What a person can do about each step. */
const STEP_HINT: Record<JobStep, string> = {
  draw: "The cron tries again every 5 minutes. The shop can also press Draw on the drawing's page.",
  pickup_emails:
    "Winners without a code can't pick up. The shop can press \"Send pickup emails\" on the drawing's page; nothing retries by itself.",
  shop_drawn_email: "The drawing was drawn and winners were emailed; only the note to the shop is missing.",
  outcome_emails: "The cron tries again every 5 minutes.",
  shop_welcome: "The cron tries again every 5 minutes. A rerun of shop:create also sends a fresh link.",
  retention: "The daily cron tries again tomorrow. Until it runs, entrants' data is kept past the promise.",
  cron: "The whole run failed before or between steps. The next run tries again.",
};

/** Failures closer together than this, for the same step and drawing, are recorded but not emailed again. */
export const ALERT_EVERY_MS = 60 * 60 * 1000;
/** Failure records older than this are deleted by the daily summary. */
export const FAILURE_RETENTION_DAYS = 7;

export interface AlertContext {
  db: Database;
  mailer: Mailer;
  config: Pick<AppConfig, "adminEmails" | "appEnv" | "appUrl">;
}

/** The error's class, never its message: Resend's messages can quote the address it refused. */
export function errorClass(error: unknown): string {
  if (error instanceof EmailSendError) return `${error.name} (HTTP ${error.status})`;
  if (error instanceof Error) return error.name || "Error";
  return typeof error;
}

function render(heading: string, lines: string[]): EmailContent {
  const text = `${[heading, ...lines].join("\n\n")}\n`;
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5">
    <h1 style="margin:0 0 16px;font-size:20px">${escapeHtml(heading)}</h1>
    ${lines.map((line) => `<p style="margin:0 0 12px;white-space:pre-line">${escapeHtml(line)}</p>`).join("\n    ")}
  </body>
</html>`;
  return { subject: heading, text, html };
}

/** Sends to each admin on its own, so one refused address doesn't stop the rest. True if any send worked. */
async function sendToAdmins(app: AlertContext, content: EmailContent, idempotencyKey: string): Promise<boolean> {
  let delivered = false;
  for (const to of app.config.adminEmails) {
    try {
      await app.mailer.send({ to, ...content, idempotencyKey: `${idempotencyKey}-${to}` });
      delivered = true;
    } catch (error) {
      log.error("alert.send_failed", { error: serializeError(error) });
    }
  }
  return delivered;
}

async function describeDrawing(db: Database, drawingId: string): Promise<string> {
  const found = await db
    .select({ productName: drawing.productName, shopName: drawing.sponsorName })
    .from(drawing)
    .where(eq(drawing.id, drawingId))
    .get();
  return found ? `${found.productName} at ${found.shopName} (drawing ${drawingId})` : `drawing ${drawingId}`;
}

/**
 * Records a failed job step and emails ADMIN_EMAILS, at most once an hour per step and drawing. Never throws: an
 * alert that can't be recorded or sent is logged, and the job carries on.
 */
export async function reportJobFailure(
  app: AlertContext,
  failure: { step: JobStep; drawingId?: string | null; error: unknown },
  now = Date.now(),
): Promise<{ emailed: boolean }> {
  const drawingId = failure.drawingId ?? null;
  const cls = errorClass(failure.error);
  try {
    const sameDrawing = drawingId ? eq(opsFailure.drawingId, drawingId) : isNull(opsFailure.drawingId);
    const recent = await app.db
      .select({ id: opsFailure.id })
      .from(opsFailure)
      .where(
        and(
          eq(opsFailure.step, failure.step),
          sameDrawing,
          eq(opsFailure.alerted, true),
          gte(opsFailure.createdAt, new Date(now - ALERT_EVERY_MS)),
        ),
      )
      .limit(1);
    const alert = recent.length === 0 && app.config.adminEmails.length > 0;
    // Marked alerted only once an email went out, so a failed alert doesn't silence the next hour.
    const [row] = await app.db
      .insert(opsFailure)
      .values({ step: failure.step, drawingId, errorClass: cls, alerted: false, createdAt: new Date(now) })
      .returning({ id: opsFailure.id });
    if (!alert || !row) return { emailed: false };

    const what = drawingId ? await describeDrawing(app.db, drawingId) : "not tied to one drawing";
    const content = render(`[${site.name} ${app.config.appEnv}] Failed: ${STEP_LABEL[failure.step]}`, [
      `Step: ${STEP_LABEL[failure.step]}`,
      `Drawing: ${what}`,
      `Error: ${cls}`,
      `When: ${new Date(now).toISOString()}`,
      STEP_HINT[failure.step],
      `The Worker logs have the details (event names drawing.*, shop.*, cron.failed). Further failures of this step for this drawing are counted in the daily summary, and emailed again after an hour.`,
      `${app.config.appUrl}/admin`,
    ]);
    const hour = Math.floor(now / ALERT_EVERY_MS);
    if (!(await sendToAdmins(app, content, `alert-${failure.step}-${drawingId ?? "none"}-${hour}`))) {
      return { emailed: false };
    }
    await app.db.update(opsFailure).set({ alerted: true }).where(eq(opsFailure.id, row.id));
    log.info("alert.sent", { step: failure.step, drawingId });
    return { emailed: true };
  } catch (error) {
    log.error("alert.failed", { step: failure.step, drawingId, error: serializeError(error) });
    return { emailed: false };
  }
}

export interface DailySummary {
  drawn: { drawingId: string; productName: string; shopName: string; entries: number }[];
  failures: { step: JobStep; failures: number }[];
  winnersWaitingForCode: number;
}

/** Gathers the last 24 hours' figures. No entrant data: counts, product and shop names only. */
export async function dailySummary(db: Database, now = Date.now()): Promise<DailySummary> {
  const since = new Date(now - DAY_MS);
  const drawn = await db
    .select({
      drawingId: drawing.id,
      productName: drawing.productName,
      shopName: shop.name,
      entries: drawing.entryCount,
    })
    .from(drawing)
    .innerJoin(shop, eq(shop.id, drawing.shopId))
    .where(and(gte(drawing.drawnAt, since), lt(drawing.drawnAt, new Date(now))))
    .orderBy(desc(drawing.drawnAt));
  const failures = await db
    .select({ step: opsFailure.step, failures: count() })
    .from(opsFailure)
    .where(gte(opsFailure.createdAt, since))
    .groupBy(opsFailure.step);
  const [waiting] = await db
    .select({ n: count() })
    .from(entry)
    .innerJoin(drawing, eq(drawing.id, entry.drawingId))
    .where(and(eq(entry.winStatus, "won"), isNull(entry.notifiedAt), isNotNull(entry.email), isNull(drawing.purgedAt)));
  return {
    drawn: drawn.map((row) => ({ ...row, entries: row.entries ?? 0 })),
    failures: failures.map((row) => ({ step: row.step as JobStep, failures: row.failures })),
    winnersWaitingForCode: waiting?.n ?? 0,
  };
}

export function dailySummaryEmail(summary: DailySummary, env: string, appUrl: string): EmailContent {
  const failed = summary.failures.reduce((total, row) => total + row.failures, 0);
  const emailFailures = summary.failures
    .filter((row) => row.step !== "draw" && row.step !== "retention" && row.step !== "cron")
    .reduce((total, row) => total + row.failures, 0);
  const headline = `${summary.drawn.length} ${summary.drawn.length === 1 ? "drawing" : "drawings"} drawn, ${emailFailures} email ${emailFailures === 1 ? "failure" : "failures"}`;
  return render(`[${site.name} ${env}] Daily summary: ${headline}`, [
    `Last 24 hours: ${headline}${failed > emailFailures ? `, ${failed - emailFailures} other job failures` : ""}.`,
    summary.drawn.length > 0
      ? `Drawn:\n${summary.drawn.map((d) => `- ${d.productName} at ${d.shopName}: ${d.entries} entries (drawing ${d.drawingId})`).join("\n")}`
      : "Drawn: none.",
    summary.failures.length > 0
      ? `Failures:\n${summary.failures.map((f) => `- ${STEP_LABEL[f.step] ?? f.step}: ${f.failures}`).join("\n")}`
      : "Failures: none.",
    `Winners still waiting for their pickup code email: ${summary.winnersWaitingForCode}.`,
    `${appUrl}/admin`,
  ]);
}

/** The daily email to ADMIN_EMAILS, then deletes failure records older than FAILURE_RETENTION_DAYS. Never throws. */
export async function sendDailySummary(app: AlertContext, now = Date.now()): Promise<{ sent: boolean }> {
  try {
    const summary = await dailySummary(app.db, now);
    const day = new Date(now).toISOString().slice(0, 10);
    const sent = await sendToAdmins(
      app,
      dailySummaryEmail(summary, app.config.appEnv, app.config.appUrl),
      `daily-${day}`,
    );
    await app.db.delete(opsFailure).where(lt(opsFailure.createdAt, new Date(now - FAILURE_RETENTION_DAYS * DAY_MS)));
    log.info("alert.daily_summary", { drawn: summary.drawn.length, sent });
    return { sent };
  } catch (error) {
    log.error("alert.daily_summary_failed", { error: serializeError(error) });
    return { sent: false };
  }
}
