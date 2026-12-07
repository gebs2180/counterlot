/** The daily job deletes entrants' personal data 30 days after pickup ends, and keeps the draw checkable. */
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { drawing, entry, shop } from "~/db/schema";
import { checkDraw } from "~/lib/draw";
import { DAY_MS, DRAW_GRACE_MS, RELEASE_DAYS_AFTER_PICKUP, RETENTION_DAYS } from "~/lib/drawings";
import { createDrawing, drawResult, pickupSecrets, releaseWin, runDraw } from "~/lib/drawings.server";
import { purgeExpiredEntrantData } from "~/lib/retention.server";
import { normalizeExcluded } from "~/lib/states";

import { scheduled } from "../../workers/scheduled";
import { createAppContext, createShopAccount, recordingMailer } from "./helpers";

const owner = createShopAccount("owner@retention.test");

/** A drawn drawing whose pickup ended `daysAgo` days before `now`. */
async function drawnDrawing(daysAgo: number, now = Date.now()) {
  await owner;
  const { app } = createAppContext();
  const row0 = await app.db.select().from(shop).get();
  if (!row0) throw new Error("no shop");
  const pickupEndsAt = now - daysAgo * DAY_MS;
  const row = await createDrawing(app.db, row0, {
    productName: "Box",
    quantity: 1,
    opensAt: new Date(pickupEndsAt - 5 * DAY_MS),
    closesAt: new Date(pickupEndsAt - 3 * DAY_MS),
    pickupStartsAt: new Date(pickupEndsAt - 2 * DAY_MS),
    pickupEndsAt: new Date(pickupEndsAt),
    excludedStates: normalizeExcluded([]),
  });
  await app.db.insert(entry).values([
    ...[0, 1, 2].map((i) => ({
      drawingId: row.id,
      email: `p${i}-${row.slug}@example.test`,
      normalizedEmail: `p${i}-${row.slug}@example.test`,
      name: `Person ${i}`,
      state: "OH",
      confirmTokenHash: "a".repeat(64),
      confirmedAt: new Date(pickupEndsAt - 4 * DAY_MS),
    })),
    { drawingId: row.id, email: `never-${row.slug}@example.test`, name: "Never", state: "OH" },
  ]);
  const { mailer } = recordingMailer();
  const mail = { db: app.db, secrets: pickupSecrets(app.config), appUrl: app.config.appUrl, mailer };
  await runDraw(mail, row, pickupEndsAt - 3 * DAY_MS + DRAW_GRACE_MS);
  return { row, mail };
}

const rowsOf = (drawingId: string) =>
  createAppContext().app.db.select().from(entry).where(eq(entry.drawingId, drawingId));

describe("retention", () => {
  it("keeps everything until 30 days after pickup ends", async () => {
    const { row } = await drawnDrawing(RETENTION_DAYS - 1);
    const { app } = createAppContext();
    expect((await purgeExpiredEntrantData(app.db)).purged).not.toContain(row.id);
    expect((await rowsOf(row.id)).every((r) => r.email)).toBe(true);
  });

  it("then deletes email, name, state and hashes, and keeps a draw anyone can still check", async () => {
    const { row } = await drawnDrawing(RETENTION_DAYS + 1);
    const { app } = createAppContext();
    const before = await drawResult(app.db, (await app.db.select().from(drawing).where(eq(drawing.id, row.id)).get())!);

    expect((await purgeExpiredEntrantData(app.db)).purged).toContain(row.id);

    const after = await rowsOf(row.id);
    expect(after).toHaveLength(3);
    for (const r of after) {
      expect(r).toMatchObject({
        email: null,
        normalizedEmail: null,
        name: null,
        state: null,
        confirmTokenHash: null,
        pickupCodeHash: null,
      });
      expect(r.confirmedAt).toBeInstanceOf(Date);
    }
    expect(after.filter((r) => r.winStatus === "won")).toHaveLength(1);

    const purged = await app.db.select().from(drawing).where(eq(drawing.id, row.id)).get();
    expect(purged?.purgedAt).toBeInstanceOf(Date);
    expect(purged?.entryCount).toBe(3);
    const again = await drawResult(app.db, purged!);
    expect(again).toEqual(before);
    expect(again.recorded).toBe(true);
    expect(
      await checkDraw({
        seedHash: row.seedHash,
        seed: row.seed,
        entryIds: [...again.order].sort(),
        publishedOrder: again.order,
        entryCount: purged?.entryCount,
      }),
    ).toEqual({ ok: true });

    // Nothing more to do on the next run.
    expect((await purgeExpiredEntrantData(app.db)).purged).not.toContain(row.id);
  });

  it("stops releases 7 days after pickup ends, so a late release can't hold data past the promise", async () => {
    const now = Date.now();
    const { row, mail } = await drawnDrawing(RETENTION_DAYS + 1, now);
    const { order } = await drawResult(mail.db, row);
    const fresh = (await mail.db.select().from(drawing).where(eq(drawing.id, row.id)).get())!;
    const ended = fresh.pickupEndsAt.getTime();

    // A day past the cutoff: refused with a message for the shop, and nothing changes.
    const late = await releaseWin(mail, fresh, order[0] as string, ended + (RELEASE_DAYS_AFTER_PICKUP + 1) * DAY_MS);
    expect(late).toEqual({
      ok: false,
      error: expect.stringContaining("only until 7 days after pickup ends") as string,
    });
    expect((await rowsOf(row.id)).find((r) => r.id === order[0])?.winStatus).toBe("won");

    // On the last day it works: the alternate's deadline is 3 days later, still long before the deletion.
    const onTime = await releaseWin(mail, fresh, order[0] as string, ended + RELEASE_DAYS_AFTER_PICKUP * DAY_MS);
    expect(onTime).toMatchObject({ ok: true, offeredTo: order[1] });

    // Deleted 30 days after pickup ends, as promised, with nothing waiting on the alternate.
    expect((await purgeExpiredEntrantData(mail.db, now)).purged).toContain(row.id);
  });

  it("waits while a win released before the 7-day limit existed is still open for pickup", async () => {
    const now = Date.now();
    const { row, mail } = await drawnDrawing(RETENTION_DAYS + 1, now);
    const { order } = await drawResult(mail.db, row);
    // As the old code allowed: the first alternate offered a win whose deadline is still ahead.
    await mail.db
      .update(entry)
      .set({ winStatus: "won", pickupDeadline: new Date(now + DAY_MS) })
      .where(eq(entry.id, order[1] as string));
    expect((await purgeExpiredEntrantData(mail.db, now)).purged).not.toContain(row.id);
    expect((await purgeExpiredEntrantData(mail.db, now + 2 * DAY_MS)).purged).toContain(row.id);
  });

  it("runs from the Worker's Cron Trigger", async () => {
    const { row } = await drawnDrawing(RETENTION_DAYS + 2);
    const ctx = createExecutionContext();
    scheduled(createScheduledController({ scheduledTime: Date.now(), cron: "0 8 * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect((await rowsOf(row.id)).every((r) => r.email === null)).toBe(true);
  });
});
