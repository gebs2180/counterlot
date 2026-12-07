/**
 * Work the Cron Triggers do (workers/scheduled.ts):
 *
 * - Every 5 minutes (FREQUENT_CRON): draw every drawing whose entries closed at least a minute ago and that nobody
 *   has drawn, email entrants who weren't drawn their outcome, and send due shop welcome emails.
 * - Daily (DAILY_CRON): delete expired entrant data and old rate-limit counters (retention.server.ts), then email
 *   ADMIN_EMAILS a summary (alerts.server.ts).
 *
 * A failed draw or email step is emailed to ADMIN_EMAILS as it happens (reportJobFailure, at most hourly per step
 * and drawing).
 *
 * Each job is safe to run twice, or at the same time as a shop's click: runDraw claims a drawing in one D1 batch,
 * a welcome is claimed before it is sent, and outcome emails are marked sent per entry under an idempotency key.
 */
import { and, eq, gt, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";

import type { Database } from "../db/client.server";
import { drawing, entry, shop, user } from "../db/schema";
import { reportJobFailure, sendDailySummary } from "./alerts.server";
import { sha256Hex } from "./draw";
import type { AppConfig } from "./config.server";
import { AUTOMATIC_RULES_VERSION, DAY_MS, DRAW_GRACE_MS } from "./drawings";
import { drawDoneEmail, notDrawnEmail, shopWelcomeEmail } from "./drawing-emails";
import {
  chunks,
  drawResult,
  type MailContext,
  PARAMS_PER_STATEMENT,
  pickupSecrets,
  runBatch,
  runDraw,
} from "./drawings.server";
import type { Auth } from "./auth-config.server";
import { BATCH_LIMIT, type Mailer } from "./email.server";
import { log, serializeError } from "./log.server";
import { runDailyJobs } from "./retention.server";

export const FREQUENT_CRON = "*/5 * * * *";
export const DAILY_CRON = "0 8 * * *";

/** How long the welcome email's "Set your password" link works. */
export const WELCOME_LINK_DAYS = 7;

export interface JobContext {
  db: Database;
  config: Pick<AppConfig, "appUrl" | "appEnv" | "authSecret" | "pickupCodeSecret" | "adminEmails">;
  mailer: Mailer;
  /** Better Auth, which stores the welcome link's password-reset token the way its own reset flow reads it. */
  auth: Pick<Auth, "$context">;
}

/**
 * Draws each closed, undrawn drawing exactly as the shop's Draw button does, then tells the shop. A drawing the shop
 * drew a moment earlier is skipped: runDraw's claim lets only one draw through.
 */
export async function drawClosedDrawings(app: JobContext, now = Date.now()): Promise<{ drawn: string[] }> {
  const due = await app.db
    .select()
    .from(drawing)
    .where(
      and(
        // A minute after the close at the earliest (DRAW_GRACE_MS), so late confirmations have settled.
        lte(drawing.closesAt, new Date(now - DRAW_GRACE_MS)),
        // A drawing nobody drew before its pickup ended is left for the shop: winners would get a window that's over.
        gt(drawing.pickupEndsAt, new Date(now)),
        // Version 1 rules promise that the sponsor starts the draw (app/lib/rules.ts).
        gte(drawing.rulesVersion, AUTOMATIC_RULES_VERSION),
        isNull(drawing.drawnAt),
        isNull(drawing.purgedAt),
      ),
    );
  const mail: MailContext = {
    db: app.db,
    secrets: pickupSecrets(app.config),
    appUrl: app.config.appUrl,
    mailer: app.mailer,
  };
  const drawn: string[] = [];
  for (const row of due) {
    let outcome;
    try {
      outcome = await runDraw(mail, row, now);
    } catch (error) {
      log.error("drawing.auto_draw_failed", { drawingId: row.id, error: serializeError(error) });
      await reportJobFailure(app, { step: "draw", drawingId: row.id, error }, now);
      continue;
    }
    // Not drawn for an ordinary reason (the shop drew first, entries changed): the next run looks again.
    if (!outcome.ok) continue;
    drawn.push(row.id);
    if (outcome.emailFailed) {
      await reportJobFailure(app, { step: "pickup_emails", drawingId: row.id, error: outcome.emailError }, now);
    }
    try {
      const owner = await app.db
        .select({ email: user.email })
        .from(shop)
        .innerJoin(user, eq(user.id, shop.userId))
        .where(eq(shop.id, row.shopId))
        .get();
      if (!owner) continue;
      await app.mailer.send({
        to: owner.email,
        idempotencyKey: `drawn-${row.id}`,
        ...drawDoneEmail({
          productName: row.productName,
          winners: outcome.winners,
          entries: outcome.entries,
          emailFailed: outcome.emailFailed,
          url: `${app.config.appUrl}/shop/drawings/${row.id}`,
        }),
      });
    } catch (error) {
      log.error("drawing.shop_drawn_email_failed", { drawingId: row.id, error: serializeError(error) });
      await reportJobFailure(app, { step: "shop_drawn_email", drawingId: row.id, error }, now);
    }
  }
  log.info("drawing.auto_draw", { due: due.length, drawn: drawn.length });
  return { drawn };
}

/** A password-reset token in Better Auth's verification table, valid for WELCOME_LINK_DAYS. */
async function setPasswordLink(app: JobContext, userId: string, now: number): Promise<string> {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const context = await app.auth.$context;
  await context.internalAdapter.createVerificationValue({
    value: userId,
    identifier: `reset-password:${token}`,
    expiresAt: new Date(now + WELCOME_LINK_DAYS * DAY_MS),
  });
  // The same link Better Auth's own reset email carries: it checks the token, then opens /reset-password.
  return `${app.config.appUrl}/api/auth/reset-password/${token}?callbackURL=${encodeURIComponent("/reset-password")}`;
}

/** Sends each shop whose welcome is due (welcomeSentAt null) its "Set your password" email. */
export async function sendShopWelcomes(app: JobContext, now = Date.now()): Promise<{ sent: number }> {
  const due = await app.db
    .select({ shopId: shop.id, userId: shop.userId, name: shop.name, email: user.email })
    .from(shop)
    .innerJoin(user, eq(user.id, shop.userId))
    .where(isNull(shop.welcomeSentAt));
  let sent = 0;
  for (const row of due) {
    // Claim first, so two runs never send two links.
    const claimed = await app.db
      .update(shop)
      .set({ welcomeSentAt: new Date(now) })
      .where(and(eq(shop.id, row.shopId), isNull(shop.welcomeSentAt)))
      .returning({ id: shop.id });
    if (claimed.length === 0) continue;
    try {
      const url = await setPasswordLink(app, row.userId, now);
      await app.mailer.send({
        to: row.email,
        ...shopWelcomeEmail({ shopName: row.name, url, days: WELCOME_LINK_DAYS }),
      });
      sent += 1;
    } catch (error) {
      log.error("shop.welcome_failed", { shopId: row.shopId, error: serializeError(error) });
      await reportJobFailure(app, { step: "shop_welcome", error }, now);
      // Due again on the next run.
      await app.db.update(shop).set({ welcomeSentAt: null }).where(eq(shop.id, row.shopId));
    }
  }
  if (due.length > 0) log.info("shop.welcomes", { due: due.length, sent });
  return { sent };
}

/** Outcome-email batches (of BATCH_LIMIT) one cron run sends at most; the rest go on the next run. */
export const OUTCOME_BATCHES_PER_RUN = 20;
/** Resend allows a few requests a second: pause between batches. */
const BATCH_PAUSE_MS = 600;

/**
 * Emails each counted entrant who wasn't drawn: thanks, not picked this time, and their place on the backup list.
 * Runs on the 5-minute cron rather than inside the Draw click, so a large drawing doesn't hold the shop's page.
 * Skips anyone already offered a win (an alternate gets the pickup email instead) and drawings past their pickup.
 */
export async function sendOutcomeEmails(
  app: JobContext,
  now = Date.now(),
  options: { pauseMs?: number } = {},
): Promise<{ sent: number; failed: boolean }> {
  const pending = and(
    isNotNull(entry.confirmedAt),
    isNotNull(entry.email),
    isNull(entry.winStatus),
    isNull(entry.outcomeEmailedAt),
  );
  const due = await app.db
    .selectDistinct({ id: drawing.id })
    .from(drawing)
    .innerJoin(entry, eq(entry.drawingId, drawing.id))
    .where(
      and(
        isNotNull(drawing.drawnAt),
        isNull(drawing.purgedAt),
        gt(drawing.pickupEndsAt, new Date(now)),
        // Version 1 rules promise no email to entrants who aren't drawn.
        gte(drawing.rulesVersion, AUTOMATIC_RULES_VERSION),
        pending,
      ),
    );
  let sent = 0;
  let budget = OUTCOME_BATCHES_PER_RUN;
  for (const { id } of due) {
    const row = await app.db.select().from(drawing).where(eq(drawing.id, id)).get();
    if (!row) continue;
    const { order, winners } = await drawResult(app.db, row);
    const position = new Map(order.map((entryId, index) => [entryId, index]));
    const losers = (
      await app.db
        .select({ id: entry.id, email: entry.email })
        .from(entry)
        .where(and(eq(entry.drawingId, row.id), pending))
    )
      .map((found) => ({ ...found, index: position.get(found.id) ?? -1 }))
      .filter((found) => found.index >= winners)
      .sort((a, b) => a.index - b.index);
    for (const batch of chunks(losers, BATCH_LIMIT)) {
      if (budget <= 0) return { sent, failed: false };
      if (budget < OUTCOME_BATCHES_PER_RUN)
        await new Promise((wait) => setTimeout(wait, options.pauseMs ?? BATCH_PAUSE_MS));
      budget -= 1;
      try {
        await app.mailer.sendBatch(
          batch.map((loser) => ({
            to: loser.email as string,
            ...notDrawnEmail({
              shopName: row.sponsorName,
              productName: row.productName,
              backupPosition: loser.index - winners + 1,
              entryId: loser.id,
              resultsUrl: `${app.config.appUrl}/d/${row.slug}/results`,
            }),
          })),
          `outcome-${await sha256Hex(batch.map((loser) => loser.id).join(","))}`,
        );
      } catch (error) {
        log.error("drawing.outcome_email_failed", { drawingId: row.id, error: serializeError(error) });
        await reportJobFailure(app, { step: "outcome_emails", drawingId: row.id, error }, now);
        return { sent, failed: true };
      }
      await runBatch(
        app.db,
        chunks(
          batch.map((loser) => loser.id),
          PARAMS_PER_STATEMENT,
        ).map((ids) =>
          app.db
            .update(entry)
            .set({ outcomeEmailedAt: new Date(now) })
            .where(inArray(entry.id, ids)),
        ),
      );
      sent += batch.length;
    }
  }
  if (sent > 0) log.info("drawing.outcome_emails", { sent });
  return { sent, failed: false };
}

/** What one Cron Trigger firing runs, by its schedule. */
export async function runScheduledJobs(app: JobContext, cron: string, now = Date.now()): Promise<void> {
  if (cron === DAILY_CRON) {
    try {
      await runDailyJobs(app.db, now);
    } catch (error) {
      log.error("retention.failed", { error: serializeError(error) });
      await reportJobFailure(app, { step: "retention", error }, now);
    }
    await sendDailySummary(app, now);
    return;
  }
  await drawClosedDrawings(app, now);
  await sendOutcomeEmails(app, now);
  await sendShopWelcomes(app, now);
}
