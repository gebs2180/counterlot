/** Alerts to ADMIN_EMAILS when a cron step fails, and the daily summary. Neither ever carries entrant data. */
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { entry, opsFailure, shop } from "~/db/schema";
import { ALERT_EVERY_MS, reportJobFailure } from "~/lib/alerts.server";
import { getAuth } from "~/lib/auth.server";
import { DAY_MS } from "~/lib/drawings";
import { createDrawing } from "~/lib/drawings.server";
import { EmailSendError, type EmailMessage, type Mailer } from "~/lib/email.server";
import { DAILY_CRON, drawClosedDrawings, runScheduledJobs, sendOutcomeEmails } from "~/lib/jobs.server";
import { normalizeExcluded } from "~/lib/states";

import { createAppContext, createShopAccount } from "./helpers";

const HOUR = 60 * 60 * 1000;
const ADMIN = "admin@example.test";

/** Single sends (alerts, the shop's note) go through; batches (entrants' emails) fail when `batchFails`. */
function mailer(options: { batchFails?: boolean; sendFails?: boolean } = {}) {
  const sent: EmailMessage[] = [];
  const mail: Mailer = {
    send(message) {
      if (options.sendFails) return Promise.reject(new Error("mail is down"));
      sent.push(message);
      return Promise.resolve();
    },
    sendBatch(messages) {
      if (options.batchFails) {
        return Promise.reject(new EmailSendError("Resend responded 429: too many, entrant@example.test", 429));
      }
      sent.push(...messages);
      return Promise.resolve();
    },
  };
  return { mail, sent, toAdmin: () => sent.filter((message) => message.to === ADMIN) };
}

function jobs(mail: Mailer) {
  const { app } = createAppContext();
  return { db: app.db, config: app.config, mailer: mail, auth: getAuth(app) };
}

let shops = 0;

async function closedDrawing(productName: string) {
  const owner = await createShopAccount(`owner${++shops}@alerts.test`);
  const { app } = createAppContext();
  const row = await app.db.select().from(shop).where(eq(shop.id, owner.id)).get();
  if (!row) throw new Error("no shop");
  const now = Date.now();
  const created = await createDrawing(app.db, row, {
    productName,
    quantity: 1,
    opensAt: new Date(now - 2 * DAY_MS),
    closesAt: new Date(now - HOUR),
    pickupStartsAt: new Date(now + DAY_MS),
    pickupEndsAt: new Date(now + 3 * DAY_MS),
    excludedStates: normalizeExcluded([]),
  });
  await app.db.insert(entry).values(
    [0, 1, 2].map((i) => ({
      drawingId: created.id,
      email: `secret-entrant${i}-${created.slug}@example.test`,
      normalizedEmail: `secret-entrant${i}-${created.slug}@example.test`,
      name: `Private Person ${i}`,
      state: "OH",
      confirmedAt: new Date(now - DAY_MS),
    })),
  );
  return created;
}

function expectNoEntrantData(messages: EmailMessage[]) {
  for (const message of messages) {
    for (const part of [message.subject, message.text, message.html]) {
      expect(part).not.toContain("secret-entrant");
      expect(part).not.toContain("Private Person");
      expect(part).not.toContain("entrant@example.test");
    }
  }
}

describe("failure alerts", () => {
  it("emails the admins when the automatic draw's pickup emails fail: the drawing, the step, the error class", async () => {
    const row = await closedDrawing("Alert box");
    const { mail, toAdmin } = mailer({ batchFails: true });
    expect((await drawClosedDrawings(jobs(mail))).drawn).toContain(row.id);

    const [alert] = toAdmin();
    expect(toAdmin()).toHaveLength(1);
    expect(alert?.subject).toBe("[Counterlot local] Failed: Winners' pickup emails");
    expect(alert?.text).toContain(`Alert box at Corner Cards (drawing ${row.id})`);
    expect(alert?.text).toContain("Error: EmailSendError (HTTP 429)");
    expectNoEntrantData(toAdmin());
  });

  it("records every failure but emails once an hour per step and drawing", async () => {
    // Not a real drawing, so the later tests' drawings (and their outcome alerts) can't collide with these rows.
    const row = { id: crypto.randomUUID() };
    const { app } = createAppContext();
    const { mail, toAdmin } = mailer();
    const alerts = { db: app.db, config: app.config, mailer: mail };
    const now = Date.now();
    const fail = (at: number, step: "outcome_emails" | "draw" = "outcome_emails") =>
      reportJobFailure(alerts, { step, drawingId: row.id, error: new TypeError("x") }, at);

    expect(await fail(now)).toEqual({ emailed: true });
    expect(await fail(now + 5 * 60 * 1000)).toEqual({ emailed: false });
    expect(await fail(now + 10 * 60 * 1000, "draw")).toEqual({ emailed: true });
    expect(await fail(now + ALERT_EVERY_MS + 1)).toEqual({ emailed: true });
    expect(toAdmin()).toHaveLength(3);
    const rows = await app.db.select().from(opsFailure).where(eq(opsFailure.drawingId, row.id));
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.errorClass === "TypeError")).toBe(true);
  });

  it("alerts on a failed outcome-email batch", async () => {
    await closedDrawing("Outcome box");
    await drawClosedDrawings(jobs(mailer().mail));
    const { mail, toAdmin } = mailer({ batchFails: true });
    // The first drawing with entrants to tell fails, whichever of this file's drawings that is.
    expect(await sendOutcomeEmails(jobs(mail), Date.now(), { pauseMs: 0 })).toMatchObject({ failed: true });
    expect(toAdmin().map((m) => m.subject)).toEqual([
      "[Counterlot local] Failed: Backup-list emails to entrants who weren't drawn",
    ]);
    expectNoEntrantData(toAdmin());
  });

  it("never throws, even when the alert itself can't be sent", async () => {
    const { app } = createAppContext();
    const { mail } = mailer({ sendFails: true });
    const result = await reportJobFailure(
      { db: app.db, config: app.config, mailer: mail },
      { step: "shop_welcome", error: new Error("boom") },
      Date.now() + 10 * DAY_MS,
    );
    expect(result).toEqual({ emailed: false });

    // That failed alert doesn't count as sent: the next failure within the hour is emailed.
    const working = mailer();
    expect(
      await reportJobFailure(
        { db: app.db, config: app.config, mailer: working.mail },
        { step: "shop_welcome", error: new Error("boom") },
        Date.now() + 10 * DAY_MS + 60 * 1000,
      ),
    ).toEqual({ emailed: true });
    expect(working.toAdmin()).toHaveLength(1);
  });
});

describe("daily summary", () => {
  it("emails drawings drawn and email failures in the last day, and drops failure records after a week", async () => {
    const row = await closedDrawing("Summary box");
    const now = Date.now();
    const { app } = createAppContext();
    await drawClosedDrawings(jobs(mailer({ batchFails: true }).mail), now);
    await app.db
      .insert(opsFailure)
      .values({ step: "draw", errorClass: "Error", alerted: false, createdAt: new Date(now - 8 * DAY_MS) });

    const { mail, toAdmin } = mailer();
    await runScheduledJobs(jobs(mail), DAILY_CRON, now + 60 * 1000);

    const [summary] = toAdmin();
    expect(summary?.subject).toMatch(/^\[Counterlot local\] Daily summary: \d+ drawings? drawn, \d+ email failures?$/);
    expect(summary?.text).toContain(`Summary box at Corner Cards: 3 entries (drawing ${row.id})`);
    expect(summary?.text).toContain("Winners' pickup emails: ");
    expect(summary?.text).toMatch(/Winners still waiting for their pickup code email: [1-9]/);
    expectNoEntrantData(toAdmin());

    const old = await app.db.select().from(opsFailure);
    expect(old.every((r) => r.createdAt.getTime() > now - 7 * DAY_MS)).toBe(true);
  });
});
