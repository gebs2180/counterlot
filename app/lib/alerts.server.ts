/**
 * Alerts for the scheduled jobs, through the Resend setup the app already has, to the addresses in ADMIN_EMAILS.
 *
 * - `reportJobFailure`: when the cron's draw or an email step fails. Every failure is recorded in `ops_failure`;
 *   an email goes out at most once an hour per step and drawing, since the 5-minute cron retries.
 * - `sendDailySummary`: once a day from the daily cron: drawings drawn and failures in the last 24 hours, emails
 *   sent, and what is still waiting to be sent. Sent every day, so a missing summary means the cron itself stopped.
 * - Request errors (`request`, from `reportError` via workers/handler.ts, keyed by route) and failed email sends
 *   (`email`, from `withEmailMonitoring`) go through `reportJobFailure` too.
 * - The email counter (`withEmailMonitoring`): counts this app's sends per UTC day in `email_send_count` and warns
 *   once a day at EMAIL_DAILY_ALERT_AT. Resend's free plan allows 100 a day for the whole account, shared by every
 *   app and project on it, and a refused send isn't retried: this count is only this app's share.
 *
 * At most MAX_ALERTS_PER_HOUR request and email alerts go out an hour in all, so a burst of distinct failures can't
 * use up the shared quota; the rest are recorded and counted in the summary. The cron's own steps (bounded by the
 * drawings due) are left out of the cap, so that noise never hides a failed draw.
 *
 * What an alert holds: the step, the drawing id, the product and shop name, and the error's class (with Resend's
 * HTTP status). Never an entrant's name or email, and never an error message, which could quote one.
 *
 * Sentry (SENTRY_DSN) and the outside health check catch what these can't: a Worker that can't start at all, Resend
 * itself down. See docs/ops/monitoring.md.
 */
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type { Database } from "../db/client.server";
import { drawing, emailSendCount, entry, opsFailure, shop } from "../db/schema";
import type { AppConfig } from "./config.server";
import { DAY_MS } from "./drawings";
import { EmailSendError, type EmailMessage, type Mailer } from "./email.server";
import { type EmailContent, escapeHtml } from "./emails";
import { log, serializeError } from "./log.server";
import { site } from "./site";

export type JobStep =
  | "draw"
  | "pickup_emails"
  | "shop_drawn_email"
  | "outcome_emails"
  | "shop_welcome"
  | "retention"
  | "cron"
  | "request"
  | "email";

const STEP_LABEL: Record<JobStep, string> = {
  draw: "Automatic draw",
  pickup_emails: "Winners' pickup emails",
  shop_drawn_email: "Email to the shop that its drawing was drawn",
  outcome_emails: "Backup-list emails to entrants who weren't drawn",
  shop_welcome: "Shop welcome email",
  retention: "Daily deletion of expired entrant data",
  cron: "Scheduled job run",
  request: "Server error on a page or API call",
  email: "Email send",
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
  request:
    "Visitors got an error page. Look up the route in Workers Logs (event error.unhandled) or Sentry; if it started at a deploy, roll back.",
  email:
    "Someone didn't get an email (an entry confirmation, a sign-in link). HTTP 429 means the Resend quota is used up for the day; check the Resend dashboard.",
};

/** Steps whose alerts count toward MAX_ALERTS_PER_HOUR: the ones outside traffic can set off in numbers. */
const CAPPED_STEPS: readonly JobStep[] = ["request", "email"];

/** Failures closer together than this, for the same step and drawing, are recorded but not emailed again. */
export const ALERT_EVERY_MS = 60 * 60 * 1000;
/** Failure records older than this are deleted by the daily summary. */
export const FAILURE_RETENTION_DAYS = 7;
/** Request and email failure emails in any hour, across every route and status (CAPPED_STEPS). */
export const MAX_ALERTS_PER_HOUR = 10;
/** Daily email counts older than this are deleted by the daily summary. */
export const EMAIL_COUNT_RETENTION_DAYS = 30;

export interface AlertContext {
  db: Database;
  mailer: Mailer;
  config: Pick<AppConfig, "adminEmails" | "appEnv" | "appUrl">;
}

/** A mailer that counts and reports its sends (withEmailMonitoring), with the plain one behind it. */
interface MonitoredMailer extends Mailer {
  readonly unmonitored: Mailer;
}

/** Alerts go out on the plain mailer, so an alert about email can't set off another. */
function plainMailer(mailer: Mailer): Mailer {
  return "unmonitored" in mailer ? (mailer as MonitoredMailer).unmonitored : mailer;
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Adds `sent` sends to today's count and returns the new count. */
export async function recordEmailSent(db: Database, sent = 1, now = Date.now()): Promise<number> {
  const [row] = await db
    .insert(emailSendCount)
    .values({ day: utcDay(now), sent })
    .onConflictDoUpdate({ target: emailSendCount.day, set: { sent: sql`${emailSendCount.sent} + ${sent}` } })
    .returning({ sent: emailSendCount.sent });
  return row?.sent ?? 0;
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
  const mailer = plainMailer(app.mailer);
  for (const to of app.config.adminEmails) {
    try {
      await mailer.send({ to, ...content, idempotencyKey: `${idempotencyKey}-${to}` });
      delivered = true;
      await recordEmailSent(app.db).catch((error: unknown) => {
        log.error("email.count_failed", { error: serializeError(error) });
      });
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
 * Records a failure and emails ADMIN_EMAILS: at most once an hour per step, drawing and key (a route for `request`),
 * and at most MAX_ALERTS_PER_HOUR emails an hour in all. Never throws: an alert that can't be recorded or sent is
 * logged, and the job carries on.
 */
export async function reportJobFailure(
  app: AlertContext,
  failure: { step: JobStep; drawingId?: string | null; key?: string | null; error: unknown },
  now = Date.now(),
): Promise<{ emailed: boolean }> {
  const drawingId = failure.drawingId ?? null;
  const key = failure.key?.slice(0, 200) ?? null;
  const cls = errorClass(failure.error);
  try {
    const [row] = await app.db
      .insert(opsFailure)
      .values({ step: failure.step, drawingId, key, errorClass: cls, alerted: false, createdAt: new Date(now) })
      .returning({ id: opsFailure.id });
    if (!row || app.config.adminEmails.length === 0) return { emailed: false };
    if (!(await claimAlert(app.db, row.id, { step: failure.step, drawingId, key }, now))) return { emailed: false };

    const what = drawingId ? await describeDrawing(app.db, drawingId) : "not tied to one drawing";
    const content = render(`[${site.name} ${app.config.appEnv}] Failed: ${STEP_LABEL[failure.step]}`, [
      `Step: ${STEP_LABEL[failure.step]}`,
      key ? `Where: ${key}` : `Drawing: ${what}`,
      `Error: ${cls}`,
      `When: ${new Date(now).toISOString()}`,
      STEP_HINT[failure.step],
      `The Worker logs have the details (event names error.unhandled, email.*, drawing.*, shop.*, cron.failed). Further failures of this kind are counted in the daily summary, and emailed again after an hour.`,
      `${app.config.appUrl}/admin`,
    ]);
    if (!(await sendToAdmins(app, content, `alert-${row.id}`))) {
      // Released, so a failed alert doesn't silence the next hour.
      await app.db.update(opsFailure).set({ alerted: false }).where(eq(opsFailure.id, row.id));
      return { emailed: false };
    }
    log.info("alert.sent", { step: failure.step, drawingId, key });
    return { emailed: true };
  } catch (error) {
    log.error("alert.failed", { step: failure.step, drawingId, key, error: serializeError(error) });
    return { emailed: false };
  }
}

/**
 * Marks the failure as the one to email, in one statement so concurrent failures can't both claim it: only when no
 * other failure of this step, drawing and key was emailed in the last hour and, for CAPPED_STEPS, fewer than
 * MAX_ALERTS_PER_HOUR of those were.
 */
async function claimAlert(
  db: Database,
  id: string,
  { step, drawingId, key }: { step: JobStep; drawingId: string | null; key: string | null },
  now: number,
): Promise<boolean> {
  const since = new Date(now - ALERT_EVERY_MS);
  const until = new Date(now);
  const same = alias(opsFailure, "same_kind");
  const any = alias(opsFailure, "any_kind");
  const claimed = await db
    .update(opsFailure)
    .set({ alerted: true })
    .where(
      and(
        eq(opsFailure.id, id),
        notExists(
          db
            .select({ id: same.id })
            .from(same)
            .where(
              and(
                eq(same.step, step),
                drawingId ? eq(same.drawingId, drawingId) : isNull(same.drawingId),
                key ? eq(same.key, key) : isNull(same.key),
                eq(same.alerted, true),
                gte(same.createdAt, since),
                lte(same.createdAt, until),
              ),
            ),
        ),
        CAPPED_STEPS.includes(step)
          ? lt(
              sql`(${db
                .select({ n: count() })
                .from(any)
                .where(
                  and(
                    inArray(any.step, [...CAPPED_STEPS]),
                    eq(any.alerted, true),
                    gte(any.createdAt, since),
                    lte(any.createdAt, until),
                  ),
                )})`,
              MAX_ALERTS_PER_HOUR,
            )
          : undefined,
      ),
    )
    .returning({ id: opsFailure.id });
  if (claimed.length === 0) log.info("alert.throttled", { step, drawingId, key });
  return claimed.length > 0;
}

/** The quota warning, once per UTC day: claimed atomically, so two sends crossing the line together warn once. */
async function warnIfOverQuota(app: AlertContext, threshold: number, sent: number, now: number): Promise<void> {
  if (sent < threshold) return;
  const day = utcDay(now);
  const claimed = await app.db
    .update(emailSendCount)
    .set({ warned: true })
    .where(and(eq(emailSendCount.day, day), eq(emailSendCount.warned, false)))
    .returning({ day: emailSendCount.day });
  if (claimed.length === 0) return;
  log.warn("email.daily_threshold", { sent, threshold });
  const content = render(`[${site.name} ${app.config.appEnv}] Email warning: ${sent} sent today`, [
    `${site.name} has sent ${sent} emails since midnight UTC (${day}). The warning line is EMAIL_DAILY_ALERT_AT = ${threshold}.`,
    "Resend's free plan allows 100 emails a day for the whole account, shared by every app and project on it. Past the limit, sends fail with HTTP 429 and are not retried: entry confirmations, pickup codes and sign-in mail stop in every app until midnight UTC.",
    "Check the Resend dashboard's usage before the next drawing is drawn: a drawing emails every entrant.",
    `${app.config.appUrl}/admin`,
  ]);
  await sendToAdmins(app, content, `email-quota-${day}`);
}

/**
 * The mailer request code and jobs use: counts every accepted send (a batch counts each message) and warns once a
 * day at the threshold, and reports a failed send as an `email` failure before passing the error on. Counting and
 * alerting never fail a send.
 */
export function withEmailMonitoring(app: AlertContext, threshold: number): Mailer {
  const inner = plainMailer(app.mailer);
  async function monitored(sends: number, send: () => Promise<void>): Promise<void> {
    try {
      await send();
    } catch (error) {
      const status = error instanceof EmailSendError ? `HTTP ${error.status}` : errorClass(error);
      await reportJobFailure(app, { step: "email", key: status, error });
      throw error;
    }
    try {
      const now = Date.now();
      await warnIfOverQuota(app, threshold, await recordEmailSent(app.db, sends, now), now);
    } catch (error) {
      log.error("email.count_failed", { error: serializeError(error) });
    }
  }
  const mailer: MonitoredMailer = {
    unmonitored: inner,
    send: (message: EmailMessage) => monitored(1, () => inner.send(message)),
    sendBatch: (messages, idempotencyKey) =>
      monitored(messages.length, () => inner.sendBatch(messages, idempotencyKey)),
  };
  return mailer;
}

export interface DailySummary {
  drawn: { drawingId: string; productName: string; shopName: string; entries: number }[];
  failures: { step: JobStep; failures: number }[];
  winnersWaitingForCode: number;
  emailsSentToday: number;
  emailsSentYesterday: number;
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
  const sends = await db
    .select({ day: emailSendCount.day, sent: emailSendCount.sent })
    .from(emailSendCount)
    .where(gte(emailSendCount.day, utcDay(now - DAY_MS)));
  const sentOn = (day: string) => sends.find((row) => row.day === day)?.sent ?? 0;
  return {
    emailsSentToday: sentOn(utcDay(now)),
    emailsSentYesterday: sentOn(utcDay(now - DAY_MS)),
    drawn: drawn.map((row) => ({ ...row, entries: row.entries ?? 0 })),
    failures: failures.map((row) => ({ step: row.step as JobStep, failures: row.failures })),
    winnersWaitingForCode: waiting?.n ?? 0,
  };
}

export function dailySummaryEmail(summary: DailySummary, env: string, appUrl: string): EmailContent {
  const failed = summary.failures.reduce((total, row) => total + row.failures, 0);
  // Every failed send is recorded as an `email` failure, wherever it was sent from; a cron email step that failed
  // because of one is recorded under its own step too, so only `email` counts here.
  const emailFailures = summary.failures
    .filter((row) => row.step === "email")
    .reduce((total, row) => total + row.failures, 0);
  const headline = `${summary.drawn.length} ${summary.drawn.length === 1 ? "drawing" : "drawings"} drawn, ${emailFailures} email ${emailFailures === 1 ? "failure" : "failures"}`;
  return render(`[${site.name} ${env}] Daily summary: ${headline}`, [
    `Last 24 hours: ${headline}${failed > emailFailures ? `, ${failed - emailFailures} other failures` : ""}.`,
    summary.drawn.length > 0
      ? `Drawn:\n${summary.drawn.map((d) => `- ${d.productName} at ${d.shopName}: ${d.entries} entries (drawing ${d.drawingId})`).join("\n")}`
      : "Drawn: none.",
    summary.failures.length > 0
      ? `Failures:\n${summary.failures.map((f) => `- ${STEP_LABEL[f.step] ?? f.step}: ${f.failures}`).join("\n")}`
      : "Failures: none.",
    `Winners still waiting for their pickup code email: ${summary.winnersWaitingForCode}.`,
    `Emails sent by this app: ${summary.emailsSentYesterday} yesterday, ${summary.emailsSentToday} so far today (UTC).`,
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
    await app.db
      .delete(emailSendCount)
      .where(lt(emailSendCount.day, utcDay(now - EMAIL_COUNT_RETENTION_DAYS * DAY_MS)));
    log.info("alert.daily_summary", { drawn: summary.drawn.length, sent });
    return { sent };
  } catch (error) {
    log.error("alert.daily_summary_failed", { error: serializeError(error) });
    return { sent: false };
  }
}
