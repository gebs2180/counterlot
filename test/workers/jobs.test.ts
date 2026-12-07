/** The 5-minute cron: shop welcome emails with a "Set your password" link, and the automatic draw at close. */
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { drawing, entry, shop, user, verification } from "~/db/schema";
import { getAuth } from "~/lib/auth.server";
import { DAY_MS } from "~/lib/drawings";
import { createDrawing, drawResult, pickupSecrets, releaseWin, runDraw } from "~/lib/drawings.server";
import type { Mailer } from "~/lib/email.server";
import {
  drawClosedDrawings,
  FREQUENT_CRON,
  sendOutcomeEmails,
  sendShopWelcomes,
  WELCOME_LINK_DAYS,
} from "~/lib/jobs.server";
import { normalizeExcluded } from "~/lib/states";

import { buildShopSql } from "../../scripts/lib/shop-sql";
import { scheduled } from "../../workers/scheduled";
import { APP_URL, createAppContext, createShopAccount, recordingMailer } from "./helpers";

const HOUR = 60 * 60 * 1000;

const SHOP = {
  name: "Corner Cards",
  city: "Columbus",
  state: "OH",
  pickupAddress: "1 Main St",
  contactEmail: "hello@corner.test",
  timeZone: "America/New_York",
};

function jobs(mailer: Mailer) {
  const { app } = createAppContext();
  return { db: app.db, config: app.config, mailer, auth: getAuth(app) };
}

async function invite(email: string) {
  const { app } = createAppContext();
  for (const statement of buildShopSql({ ...SHOP, email, now: Date.now() })
    .trim()
    .split("\n")) {
    await app.env.DB.prepare(statement).run();
  }
}

const linkFrom = (text: string) => /(http\S*?\/api\/auth\/reset-password\/([0-9a-f]+)\S*)/.exec(text);

describe("shop welcome email", () => {
  it("sends a new shop one set-password link that works for 7 days, then lets it sign in", async () => {
    await invite("welcome@corner.test");
    const { mailer, sent } = recordingMailer();
    expect(await sendShopWelcomes(jobs(mailer))).toEqual({ sent: 1 });
    expect(sent[0]?.to).toBe("welcome@corner.test");
    expect(sent[0]?.subject).toContain("set your password");
    expect(sent[0]?.text).toContain("Corner Cards");
    const [, url, token] = linkFrom(sent[0]?.text ?? "") ?? [];
    expect(url).toContain(`${APP_URL}/api/auth/reset-password/`);

    // Nothing more to send on the next run.
    expect(await sendShopWelcomes(jobs(recordingMailer().mailer))).toEqual({ sent: 0 });

    const { app } = createAppContext();
    const stored = (await app.db.select().from(verification)).find((v) => v.identifier === `reset-password:${token}`);
    const lasts = (stored?.expiresAt.getTime() ?? 0) - Date.now();
    expect(lasts).toBeGreaterThan((WELCOME_LINK_DAYS - 0.1) * DAY_MS);
    expect(lasts).toBeLessThanOrEqual(WELCOME_LINK_DAYS * DAY_MS);

    // Better Auth's link checks the token and opens the app's reset page with it.
    const auth = getAuth(app);
    const opened = await auth.handler(new Request(url ?? ""));
    expect(opened.headers.get("Location")).toBe(`${APP_URL}/reset-password?token=${token}`);
    const password = "a-long-enough-shop-password";
    const reset = await auth.handler(
      new Request(`${APP_URL}/api/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: APP_URL },
        body: JSON.stringify({ token, newPassword: password }),
      }),
    );
    expect(reset.status).toBe(200);
    const signIn = await auth.api.signInEmail({ body: { email: "welcome@corner.test", password }, asResponse: true });
    expect(signIn.status).toBe(200);

    // A rerun of shop:create for a shop with a password only updates the profile: no new link.
    await invite("welcome@corner.test");
    expect(await sendShopWelcomes(jobs(recordingMailer().mailer))).toEqual({ sent: 0 });
  });

  it("sends a fresh link when shop:create runs again for a shop that hasn't set a password", async () => {
    await invite("again@corner.test");
    await sendShopWelcomes(jobs(recordingMailer().mailer));
    await invite("again@corner.test");
    const { mailer, sent } = recordingMailer();
    expect(await sendShopWelcomes(jobs(mailer))).toEqual({ sent: 1 });
    expect(sent[0]?.to).toBe("again@corner.test");
  });

  it("tries again on the next run when the email fails", async () => {
    await invite("down@corner.test");
    expect(await sendShopWelcomes(jobs(recordingMailer({ fail: true }).mailer))).toEqual({ sent: 0 });
    const { mailer, sent } = recordingMailer();
    await sendShopWelcomes(jobs(mailer));
    expect(sent.map((message) => message.to)).toEqual(["down@corner.test"]);
  });

  it("doesn't welcome shops that existed before the welcome email", async () => {
    await createShopAccount("old@corner.test");
    const { mailer, sent } = recordingMailer();
    await sendShopWelcomes(jobs(mailer));
    expect(sent.map((message) => message.to)).not.toContain("old@corner.test");
  });
});

let shopCount = 0;

/** A drawing whose entries closed an hour ago, with `confirmed` confirmed entries. */
async function closedDrawing(confirmed: number, closesIn = -HOUR) {
  const owner = await createShopAccount(`owner${++shopCount}@draw.test`);
  const { app } = createAppContext();
  const row = await app.db.select().from(shop).where(eq(shop.id, owner.id)).get();
  if (!row) throw new Error("no shop");
  const now = Date.now();
  const created = await createDrawing(app.db, row, {
    productName: "Booster box",
    quantity: 2,
    opensAt: new Date(now - 2 * DAY_MS),
    closesAt: new Date(now + closesIn),
    pickupStartsAt: new Date(now + DAY_MS),
    pickupEndsAt: new Date(now + 3 * DAY_MS),
    excludedStates: normalizeExcluded([]),
  });
  const rows = Array.from({ length: confirmed }, (_, i) => ({
    drawingId: created.id,
    email: `e${i}-${created.slug}@example.test`,
    normalizedEmail: `e${i}-${created.slug}@example.test`,
    name: `Entrant ${i}`,
    state: "OH",
    confirmedAt: new Date(now - DAY_MS),
  }));
  if (rows.length > 0) await app.db.insert(entry).values(rows);
  const shopEmail = (await app.db.select().from(user).where(eq(user.id, owner.userId)).get())?.email;
  return { row: created, shopEmail };
}

const drawnAt = async (id: string) =>
  (await createAppContext().app.db.select().from(drawing).where(eq(drawing.id, id)).get())?.drawnAt;

describe("automatic draw at close", () => {
  it("draws a closed drawing, emails its winners, and tells the shop; a second run does nothing", async () => {
    const { row, shopEmail } = await closedDrawing(3);
    const { mailer, sent } = recordingMailer();
    expect((await drawClosedDrawings(jobs(mailer))).drawn).toContain(row.id);
    expect(await drawnAt(row.id)).toBeInstanceOf(Date);

    const notice = sent.find((message) => message.to === shopEmail);
    expect(notice?.subject).toBe("Your drawing is done: Booster box");
    expect(notice?.text).toContain("2 winners from 3 entries");
    expect(notice?.text).toContain(`${APP_URL}/shop/drawings/${row.id}`);
    expect(sent.filter((message) => message.subject.startsWith("You were drawn"))).toHaveLength(2);

    const again = recordingMailer();
    expect((await drawClosedDrawings(jobs(again.mailer))).drawn).not.toContain(row.id);
    expect(again.sent.filter((message) => message.to === shopEmail)).toHaveLength(0);
  });

  it("leaves drawings that are still open, and ones whose pickup window is already over", async () => {
    const { row } = await closedDrawing(2, HOUR);
    expect((await drawClosedDrawings(jobs(recordingMailer().mailer))).drawn).not.toContain(row.id);
    expect(await drawnAt(row.id)).toBeNull();

    const stale = await closedDrawing(2);
    const afterPickup = stale.row.pickupEndsAt.getTime() + 1;
    expect((await drawClosedDrawings(jobs(recordingMailer().mailer), afterPickup)).drawn).not.toContain(stale.row.id);
    expect(await drawnAt(stale.row.id)).toBeNull();
  });

  it("waits until entries have been closed for a minute", async () => {
    const { row } = await closedDrawing(2, -HOUR);
    const closes = row.closesAt.getTime();
    const mailer = () => jobs(recordingMailer().mailer);
    expect((await drawClosedDrawings(mailer(), closes + 30 * 1000)).drawn).not.toContain(row.id);
    expect(await drawnAt(row.id)).toBeNull();
    expect((await drawClosedDrawings(mailer(), closes + 60 * 1000)).drawn).toContain(row.id);
  });

  it("skips a drawing the shop already drew, and draws once when a click and the cron race", async () => {
    const drawnFirst = await closedDrawing(2);
    const { app } = createAppContext();
    const mail = { db: app.db, secrets: pickupSecrets(app.config), appUrl: app.config.appUrl };
    await runDraw({ ...mail, mailer: recordingMailer().mailer }, drawnFirst.row);
    const { mailer, sent } = recordingMailer();
    expect((await drawClosedDrawings(jobs(mailer))).drawn).not.toContain(drawnFirst.row.id);
    expect(sent.filter((message) => message.to === drawnFirst.shopEmail)).toHaveLength(0);

    const raced = await closedDrawing(4);
    const click = recordingMailer();
    const cron = recordingMailer();
    const [byClick, byCron] = await Promise.all([
      runDraw({ ...mail, mailer: click.mailer }, raced.row),
      drawClosedDrawings(jobs(cron.mailer)),
    ]);
    const draws = [byClick.ok, byCron.drawn.includes(raced.row.id)].filter(Boolean);
    expect(draws).toHaveLength(1);
    const winners = await app.db.select().from(entry).where(eq(entry.drawingId, raced.row.id));
    expect(winners.filter((r) => r.winStatus === "won")).toHaveLength(2);
    const pickupEmails = [...click.sent, ...cron.sent].filter((m) => m.subject.startsWith("You were drawn"));
    expect(pickupEmails).toHaveLength(2);
  });

  it("leaves drawings made under version 1 rules, which promise the shop starts the draw", async () => {
    const { row } = await closedDrawing(2);
    const { app } = createAppContext();
    await app.db.update(drawing).set({ rulesVersion: 1 }).where(eq(drawing.id, row.id));
    expect((await drawClosedDrawings(jobs(recordingMailer().mailer))).drawn).not.toContain(row.id);
    expect(await drawnAt(row.id)).toBeNull();

    // Drawn by the shop, a version 1 drawing sends no outcome emails either.
    const mail = { db: app.db, secrets: pickupSecrets(app.config), appUrl: app.config.appUrl };
    const v1 = (await app.db.select().from(drawing).where(eq(drawing.id, row.id)).get())!;
    await runDraw({ ...mail, mailer: recordingMailer().mailer }, v1);
    const emails = (await app.db.select().from(entry).where(eq(entry.drawingId, row.id))).map((r) => r.email ?? "");
    const { mailer, sent } = recordingMailer();
    await sendOutcomeEmails(jobs(mailer), Date.now(), { pauseMs: 0 });
    expect(sent.filter((m) => emails.includes(m.to))).toHaveLength(0);
  });

  it("runs from the 5-minute Cron Trigger", async () => {
    const { row } = await closedDrawing(1);
    const ctx = createExecutionContext();
    scheduled(createScheduledController({ scheduledTime: Date.now(), cron: FREQUENT_CRON }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(await drawnAt(row.id)).toBeInstanceOf(Date);
  });
});

describe("outcome emails for entrants who weren't drawn", () => {
  const outcomeTo = <T extends { to: string; subject: string }>(sent: T[], drawingEmails: string[]) =>
    sent.filter((m) => m.subject.startsWith("Drawing results:") && drawingEmails.includes(m.to));

  it("tells each one, once, with their place on the backup list in draw order", async () => {
    const { row } = await closedDrawing(5);
    const { app } = createAppContext();
    const mail = { db: app.db, secrets: pickupSecrets(app.config), appUrl: app.config.appUrl };
    const winnersRun = recordingMailer();
    await runDraw({ ...mail, mailer: winnersRun.mailer }, row);
    // The click itself sends only the pickup codes.
    expect(winnersRun.sent.filter((m) => m.subject.startsWith("Drawing results:"))).toHaveLength(0);

    const drawn = (await app.db.select().from(drawing).where(eq(drawing.id, row.id)).get())!;
    const { order } = await drawResult(app.db, drawn);
    const emailOf = new Map(
      (await app.db.select().from(entry).where(eq(entry.drawingId, row.id))).map((r) => [r.id, r.email ?? ""]),
    );
    const backups = order.slice(2).map((id) => emailOf.get(id) ?? "");

    const { mailer, sent } = recordingMailer();
    await sendOutcomeEmails(jobs(mailer), Date.now(), { pauseMs: 0 });
    const outcomes = outcomeTo(sent, [...emailOf.values()]);
    expect(outcomes.map((m) => m.to)).toEqual(backups);
    outcomes.forEach((m, i) => {
      expect(m.text).toContain("You weren't picked this time");
      expect(m.text).toContain(`You're #${i + 1} on the backup list`);
      expect(m.text).toContain(`${APP_URL}/d/${row.slug}/results`);
    });

    const again = recordingMailer();
    await sendOutcomeEmails(jobs(again.mailer), Date.now(), { pauseMs: 0 });
    expect(outcomeTo(again.sent, [...emailOf.values()])).toHaveLength(0);
  });

  it("skips an alternate already offered a win, and tries again after a failure", async () => {
    const { row } = await closedDrawing(4);
    const { app } = createAppContext();
    const mail = {
      db: app.db,
      secrets: pickupSecrets(app.config),
      appUrl: app.config.appUrl,
      mailer: recordingMailer().mailer,
    };
    await runDraw(mail, row);
    const drawn = (await app.db.select().from(drawing).where(eq(drawing.id, row.id)).get())!;
    const [firstWinner, , firstBackup, secondBackup] = (await drawResult(app.db, drawn)).order;
    // The first winner's pickup lapses: the first backup is offered the win (and gets the pickup email instead).
    await releaseWin(mail, drawn, firstWinner ?? "", drawn.pickupEndsAt.getTime() + 1);
    const rows = await app.db.select().from(entry).where(eq(entry.drawingId, row.id));
    expect(rows.find((r) => r.id === firstBackup)?.winStatus).toBe("won");
    const emails = rows.map((r) => r.email ?? "");

    const down = recordingMailer({ fail: true });
    expect(await sendOutcomeEmails(jobs(down.mailer), Date.now(), { pauseMs: 0 })).toMatchObject({ failed: true });
    const { mailer, sent } = recordingMailer();
    await sendOutcomeEmails(jobs(mailer), Date.now(), { pauseMs: 0 });
    const outcomes = outcomeTo(sent, emails);
    expect(outcomes.map((m) => m.to)).toEqual([rows.find((r) => r.id === secondBackup)?.email]);
    expect(outcomes[0]?.text).toContain("You're #2 on the backup list");
  });

  it("sends nothing for drawings not drawn yet or past their pickup window", async () => {
    const open = await closedDrawing(3, HOUR);
    const past = await closedDrawing(3);
    const { app } = createAppContext();
    const mail = {
      db: app.db,
      secrets: pickupSecrets(app.config),
      appUrl: app.config.appUrl,
      mailer: recordingMailer().mailer,
    };
    await runDraw(mail, past.row);
    const emails = (await app.db.select().from(entry))
      .filter((r) => r.drawingId === open.row.id || r.drawingId === past.row.id)
      .map((r) => r.email ?? "");
    const { mailer, sent } = recordingMailer();
    await sendOutcomeEmails(jobs(mailer), past.row.pickupEndsAt.getTime() + 1, { pauseMs: 0 });
    expect(outcomeTo(sent, emails)).toHaveLength(0);
  });
});
