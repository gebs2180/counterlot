/**
 * Work the Cron Triggers do (workers/scheduled.ts):
 *
 * - Every 5 minutes (FREQUENT_CRON): draw every drawing whose entries have closed and that nobody has drawn, and
 *   send due shop welcome emails.
 * - Daily (DAILY_CRON): delete expired entrant data and old rate-limit counters (retention.server.ts).
 *
 * Each job is safe to run twice, or at the same time as a shop's click: runDraw claims a drawing in one D1 batch,
 * and a welcome is claimed before it is sent.
 */
import { and, eq, gt, isNull, lte } from "drizzle-orm";

import type { Database } from "../db/client.server";
import { drawing, shop, user } from "../db/schema";
import type { AppConfig } from "./config.server";
import { DAY_MS } from "./drawings";
import { drawDoneEmail, shopWelcomeEmail } from "./drawing-emails";
import { type MailContext, runDraw } from "./drawings.server";
import type { Auth } from "./auth-config.server";
import type { Mailer } from "./email.server";
import { log, serializeError } from "./log.server";
import { runDailyJobs } from "./retention.server";

export const FREQUENT_CRON = "*/5 * * * *";
export const DAILY_CRON = "0 8 * * *";

/** How long the welcome email's "Set your password" link works. */
export const WELCOME_LINK_DAYS = 7;

export interface JobContext {
  db: Database;
  config: Pick<AppConfig, "appUrl" | "authSecret">;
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
        lte(drawing.closesAt, new Date(now)),
        // A drawing nobody drew before its pickup ended is left for the shop: winners would get a window that's over.
        gt(drawing.pickupEndsAt, new Date(now)),
        isNull(drawing.drawnAt),
        isNull(drawing.purgedAt),
      ),
    );
  const mail: MailContext = {
    db: app.db,
    secret: app.config.authSecret,
    appUrl: app.config.appUrl,
    mailer: app.mailer,
  };
  const drawn: string[] = [];
  for (const row of due) {
    try {
      const outcome = await runDraw(mail, row, now);
      if (!outcome.ok) continue;
      drawn.push(row.id);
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
      log.error("drawing.auto_draw_failed", { drawingId: row.id, error: serializeError(error) });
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
      // Due again on the next run.
      await app.db.update(shop).set({ welcomeSentAt: null }).where(eq(shop.id, row.shopId));
    }
  }
  if (due.length > 0) log.info("shop.welcomes", { due: due.length, sent });
  return { sent };
}

/** What one Cron Trigger firing runs, by its schedule. */
export async function runScheduledJobs(app: JobContext, cron: string, now = Date.now()): Promise<void> {
  if (cron === DAILY_CRON) {
    await runDailyJobs(app.db, now);
    return;
  }
  await drawClosedDrawings(app, now);
  await sendShopWelcomes(app, now);
}
