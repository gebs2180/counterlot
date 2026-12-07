/** Shops running drawings: who can see what, frozen rules, the draw, pickup codes, releasing wins and the CSV. */
import { and, eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { drawing, entry, shop } from "~/db/schema";
import { checkDraw, drawOrder } from "~/lib/draw";
import { ALTERNATE_PICKUP_DAYS, DAY_MS, RELEASE_DAYS_AFTER_PICKUP, TERMS_VERSION } from "~/lib/drawings";
import {
  createDrawing,
  drawResult,
  lookupPickup,
  markPickedUp,
  parseDrawing,
  pickupCodeFor,
  pickupCodeHash,
  PICKUP_CODE_VERSION,
  pickupSecrets,
  releaseWin,
  resultRows,
  resultsCsv,
  runDraw,
  sendPickupEmails,
} from "~/lib/drawings.server";
import type { Drawing, Shop } from "~/lib/shop.server";
import { normalizeExcluded } from "~/lib/states";
import { formatInZone, toLocalInput } from "~/lib/zoned-time";
import * as results from "~/routes/d.$slug.results";
import * as shopHome from "~/routes/shop";
import * as detail from "~/routes/shop.drawings.$id";
import * as csv from "~/routes/shop.drawings.$id.results-csv";
import * as newDrawing from "~/routes/shop.drawings.new";

import {
  APP_URL,
  createAppContext,
  createShopAccount,
  createSignedInUser,
  get,
  post,
  recordingMailer,
  routeArgs,
  thrownBy,
} from "./helpers";

const HOUR = 60 * 60 * 1000;
const TZ = "America/New_York";

const ownerA = createShopAccount("a@shop-a.test", { name: "Shop A" });
const ownerB = createShopAccount("b@shop-b.test", { name: "Shop B" });

async function shopRow(id: string): Promise<Shop> {
  const row = await createAppContext().app.db.select().from(shop).where(eq(shop.id, id)).get();
  if (!row) throw new Error("no shop");
  return row;
}

/** A drawing whose entries closed an hour ago, with `confirmed` confirmed entries and one unconfirmed. */
async function closedDrawing(options: { quantity?: number; confirmed?: number; pickupEndedDaysAgo?: number } = {}) {
  const { quantity = 2, confirmed = 5, pickupEndedDaysAgo } = options;
  const owner = await shopRow((await ownerA).id);
  const now = Date.now();
  const pickupEndsAt = pickupEndedDaysAgo === undefined ? now + 3 * DAY_MS : now - pickupEndedDaysAgo * DAY_MS;
  const { app } = createAppContext();
  const row = await createDrawing(app.db, owner, {
    productName: "Booster box",
    quantity,
    opensAt: new Date(now - 2 * DAY_MS),
    closesAt: new Date(now - HOUR),
    pickupStartsAt: new Date(Math.min(now - 30 * 60 * 1000, pickupEndsAt - HOUR)),
    pickupEndsAt: new Date(pickupEndsAt),
    excludedStates: normalizeExcluded([]),
  });
  const rows = Array.from({ length: confirmed }, (_, i) => ({
    drawingId: row.id,
    email: `e${i}-${row.slug}@example.test`,
    name: `Entrant ${i}`,
    state: "OH",
    confirmedAt: new Date(now - DAY_MS),
  }));
  // D1 binds at most 100 parameters per statement; each row binds 8.
  for (let i = 0; i < rows.length; i += 10) await app.db.insert(entry).values(rows.slice(i, i + 10));
  await app.db
    .insert(entry)
    .values({ drawingId: row.id, email: `unconfirmed-${row.slug}@example.test`, name: "U", state: "OH" });
  return row;
}

function mailContext(fail = false) {
  const { app } = createAppContext();
  const { mailer, sent } = recordingMailer({ fail });
  return { mail: { db: app.db, secrets: pickupSecrets(app.config), appUrl: app.config.appUrl, mailer }, sent };
}

const codeFrom = (text: string) => /pickup code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(text)?.[1] ?? "";

async function reload(id: string): Promise<Drawing> {
  const row = await createAppContext().app.db.select().from(drawing).where(eq(drawing.id, id)).get();
  if (!row) throw new Error("gone");
  return row;
}

describe("shop pages", () => {
  it("are for shops only: another signed-in user is told they don't exist", async () => {
    const someone = await createSignedInUser("not-a-shop@example.test");
    const { context } = createAppContext();
    await expect(shopHome.loader(routeArgs(get("/shop", someone.cookie), context))).rejects.toMatchObject({
      init: { status: 404 },
    });
  });

  it("only ever show a shop its own drawings", async () => {
    const a = await ownerA;
    const b = await ownerB;
    const row = await closedDrawing();
    const { context } = createAppContext();
    const params = { id: row.id };
    for (const run of [
      () => detail.loader(routeArgs(get(`/shop/drawings/${row.id}`, b.cookie), context, params)),
      () => detail.action(routeArgs(post(`/shop/drawings/${row.id}`, { intent: "draw" }, b.cookie), context, params)),
      () => csv.loader(routeArgs(get(`/shop/drawings/${row.id}/results.csv`, b.cookie), context, params)),
    ]) {
      expect(await thrownBy(run)).toMatchObject({ init: { status: 404 } });
    }
    expect((await reload(row.id)).drawnAt).toBeNull();
    const own = await shopHome.loader(routeArgs(get("/shop", a.cookie), context));
    expect(own.drawings.map((d) => d.id)).toContain(row.id);
    const others = await shopHome.loader(routeArgs(get("/shop", b.cookie), context));
    expect(others.drawings.map((d) => d.id)).not.toContain(row.id);
  });

  it("refuse a form sent from another origin", async () => {
    const a = await ownerA;
    const { context } = createAppContext();
    const request = new Request(`${APP_URL}/shop`, {
      method: "POST",
      body: new URLSearchParams({ intent: "accept-terms", agree: "yes" }),
      headers: { Cookie: a.cookie, Origin: "https://other.autoshed.app" },
    });
    expect(await thrownBy(() => shopHome.action(routeArgs(request, context)))).toMatchObject({ init: { status: 403 } });
  });

  it("make a shop accept the terms before its first drawing", async () => {
    const fresh = await createShopAccount("new@shop-c.test", { acceptedTerms: false });
    const { context, app } = createAppContext();
    const thrown = await thrownBy(() => newDrawing.loader(routeArgs(get("/shop/drawings/new", fresh.cookie), context)));
    expect((thrown as Response).headers.get("Location")).toBe("/shop");
    expect(
      await newDrawing.action(routeArgs(post("/shop/drawings/new", { productName: "X" }, fresh.cookie), context)),
    ).toMatchObject({ init: { status: 403 } });

    await shopHome.action(routeArgs(post("/shop", { intent: "accept-terms", agree: "yes" }, fresh.cookie), context));
    const row = await app.db.select().from(shop).where(eq(shop.id, fresh.id)).get();
    expect(row?.termsVersion).toBe(TERMS_VERSION);
  });
});

describe("drawing rules", () => {
  const local = (offset: number) => toLocalInput(new Date(Date.now() + offset), TZ);
  /** The form fields, without the state checkboxes (none ticked). */
  const fields = ({ excludedStates: _, ...rest }: ReturnType<typeof valid>) => rest;
  const valid = () => ({
    productName: "Booster box",
    quantity: "3",
    opensAt: local(DAY_MS),
    closesAt: local(3 * DAY_MS),
    pickupStartsAt: local(4 * DAY_MS),
    pickupEndsAt: local(6 * DAY_MS),
    excludedStates: [] as string[],
  });

  it("always exclude NY, FL and RI, even when the form leaves them out", () => {
    const parsed = parseDrawing({ ...valid(), excludedStates: ["TX", "ZZ"] }, TZ);
    expect(parsed).toMatchObject({ ok: true, rules: { excludedStates: "FL,NY,RI,TX" } });
  });

  it.each([
    ["no product", { productName: " " }],
    ["zero quantity", { quantity: "0" }],
    ["too many", { quantity: "201" }],
    ["a fraction", { quantity: "1.5" }],
    ["closing before opening", { closesAt: local(DAY_MS / 2) }],
    ["closing in the past", { opensAt: local(-3 * DAY_MS), closesAt: local(-DAY_MS) }],
    ["pickup before closing", { pickupStartsAt: local(2 * DAY_MS) }],
    ["pickup ending before it starts", { pickupEndsAt: local(4 * DAY_MS - HOUR) }],
    ["a missing date", { opensAt: "" }],
    ["a date that doesn't exist", { opensAt: "2026-02-30T10:00" }],
  ])("refuse %s", (_, change) => {
    expect(parseDrawing({ ...valid(), ...change }, TZ)).toMatchObject({ ok: false });
  });

  it("can be changed before entries open, and not after", async () => {
    const a = await ownerA;
    const { context, app } = createAppContext();
    const created = await thrownBy(() =>
      newDrawing.action(routeArgs(post("/shop/drawings/new", fields(valid()), a.cookie), context)),
    );
    const id = /\/shop\/drawings\/(.+)$/.exec((created as Response).headers.get("Location") ?? "")?.[1] ?? "";
    const before = await reload(id);
    expect(before.quantity).toBe(3);

    const save = (fields: Record<string, string>) =>
      detail.action(routeArgs(post(`/shop/drawings/${id}`, { intent: "save", ...fields }, a.cookie), context, { id }));
    await save({ ...fields(valid()), quantity: "4" });
    const saved = await reload(id);
    expect(saved.quantity).toBe(4);
    expect(saved.seedHash).toBe(before.seedHash);

    // Entries open: the rules are fixed from now on.
    await app.db
      .update(drawing)
      .set({ opensAt: new Date(Date.now() - 1000) })
      .where(eq(drawing.id, id));
    expect(await save({ ...fields(valid()), quantity: "9" })).toMatchObject({ init: { status: 409 } });
    expect((await reload(id)).quantity).toBe(4);
    const removed = await detail.action(
      routeArgs(post(`/shop/drawings/${id}`, { intent: "delete" }, a.cookie), context, { id }),
    );
    expect(removed).toMatchObject({ init: { status: 409 } });
  });
});

describe("the draw", () => {
  it("can't run before entries close", async () => {
    const owner = await shopRow((await ownerA).id);
    const { app } = createAppContext();
    const now = Date.now();
    const open = await createDrawing(app.db, owner, {
      productName: "Box",
      quantity: 1,
      opensAt: new Date(now - HOUR),
      closesAt: new Date(now + HOUR),
      pickupStartsAt: new Date(now + 2 * HOUR),
      pickupEndsAt: new Date(now + DAY_MS),
      excludedStates: normalizeExcluded([]),
    });
    const { mail } = mailContext();
    expect(await runDraw(mail, open)).toMatchObject({ ok: false });
  });

  it("picks winners from confirmed entries by the published method, emails codes, and runs once", async () => {
    const row = await closedDrawing({ quantity: 2, confirmed: 5 });
    const { mail, sent } = mailContext();
    const outcome = await runDraw(mail, row);
    expect(outcome).toEqual({ ok: true, entries: 5, winners: 2, emailed: 2, emailFailed: false });

    const drawn = await reload(row.id);
    expect(drawn.entryCount).toBe(5);
    const counted = await createAppContext()
      .app.db.select({ id: entry.id })
      .from(entry)
      .where(and(eq(entry.drawingId, row.id), isNotNull(entry.confirmedAt)));
    const expected = await drawOrder(
      row.seed,
      counted.map(({ id }) => id),
    );
    const { order } = await drawResult(mail.db, drawn);
    expect(order).toEqual(expected);
    expect(await checkDraw({ seedHash: row.seedHash, seed: row.seed, entryIds: order, publishedOrder: order })).toEqual(
      {
        ok: true,
      },
    );

    const winners = await mail.db
      .select()
      .from(entry)
      .where(and(eq(entry.drawingId, row.id), eq(entry.winStatus, "won")));
    expect(winners.map((w) => w.id).sort()).toEqual(expected.slice(0, 2).sort());
    expect(sent.map((m) => m.to).sort()).toEqual(winners.map((w) => w.email).sort());
    expect(sent.every((m) => codeFrom(m.text))).toBe(true);
    expect(sent[0]?.text).toContain("normal posted price");

    // A second draw changes nothing and emails nobody.
    expect(await runDraw(mail, row)).toMatchObject({ ok: false });
    expect(sent).toHaveLength(2);
  });

  it("stores the order at the draw; later rows can't change it, and the public check catches a changed record", async () => {
    const row = await closedDrawing({ quantity: 2, confirmed: 6 });
    const { mail } = mailContext();
    await runDraw(mail, row);
    const stored = await mail.db
      .select({ id: entry.id, position: entry.drawPosition, winStatus: entry.winStatus })
      .from(entry)
      .where(and(eq(entry.drawingId, row.id), isNotNull(entry.drawPosition)));
    expect(stored.map((r) => r.position).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(stored.filter((r) => r.winStatus === "won").every((r) => (r.position ?? 99) < 2)).toBe(true);

    const { context } = createAppContext();
    const args = () => routeArgs(get(`/d/${row.slug}/results`), context, { slug: row.slug });
    const before = await results.loader(args());
    const check = (page: typeof before) =>
      checkDraw({
        seedHash: page.drawing.seedHash,
        seed: page.drawing.seed ?? "",
        entryIds: page.result?.entryIds ?? [],
        publishedOrder: page.result?.order ?? [],
        entryCount: page.drawing.entryCount,
      });
    expect(before.result?.recorded).toBe(true);
    expect(await check(before)).toEqual({ ok: true });

    // A confirmed entry that appears after the draw (it can't, but if it did) doesn't move anyone.
    await mail.db.insert(entry).values({
      drawingId: row.id,
      email: `late-${row.slug}@example.test`,
      name: "Late",
      state: "OH",
      confirmedAt: new Date(row.closesAt.getTime() - 1),
    });
    expect((await results.loader(args())).result?.order).toEqual(before.result?.order);

    // Tamper with the stored record: swap the first two positions. The page shows it, and the check fails.
    const [first, second] = before.result?.order ?? [];
    if (!first || !second) throw new Error("no order");
    await mail.db.batch([
      mail.db.update(entry).set({ drawPosition: -1 }).where(eq(entry.id, first)),
      mail.db.update(entry).set({ drawPosition: 0 }).where(eq(entry.id, second)),
      mail.db.update(entry).set({ drawPosition: 1 }).where(eq(entry.id, first)),
    ]);
    const tampered = await results.loader(args());
    expect(tampered.result?.order.slice(0, 2)).toEqual([second, first]);
    expect(await check(tampered)).toEqual({ ok: false, problem: "Rerunning the shuffle gives a different order." });

    // A record that drops an entry fails too.
    expect(
      await checkDraw({
        seedHash: row.seedHash,
        seed: row.seed,
        entryIds: before.result?.entryIds.slice(1) ?? [],
        publishedOrder: before.result?.order.filter((id) => id !== before.result?.entryIds[0]) ?? [],
        entryCount: 6,
      }),
    ).toMatchObject({ ok: false });
  });

  it("waits a minute after the close before drawing", async () => {
    const row = await closedDrawing({ quantity: 1, confirmed: 2 });
    const { mail } = mailContext();
    const outcome = await runDraw(mail, row, row.closesAt.getTime() + 30 * 1000);
    expect(outcome).toMatchObject({ ok: false, error: expect.stringContaining("a minute") as unknown });
    expect((await reload(row.id)).drawnAt).toBeNull();
  });

  it("refuses to claim the drawing when an entry is confirmed while the draw runs, then draws it next time", async () => {
    const row = await closedDrawing({ quantity: 1, confirmed: 3 });
    const { mail } = mailContext();
    const db = mail.db;
    // Confirm one more entry between runDraw reading the entries and its batch (the old race).
    const racing = new Proxy(db, {
      get(target, property, receiver) {
        if (property !== "batch") return Reflect.get(target, property, receiver) as unknown;
        return async (queries: Parameters<typeof db.batch>[0]) => {
          await db.insert(entry).values({
            drawingId: row.id,
            email: `racer-${row.slug}@example.test`,
            name: "Racer",
            state: "OH",
            confirmedAt: new Date(row.closesAt.getTime() - 1),
          });
          return db.batch(queries);
        };
      },
    });
    const outcome = await runDraw({ ...mail, db: racing }, row);
    expect(outcome).toEqual({ ok: false, error: "Entries changed while the draw ran. Try again in a minute." });
    const after = await reload(row.id);
    expect(after.drawnAt).toBeNull();
    expect(
      await db
        .select()
        .from(entry)
        .where(and(eq(entry.drawingId, row.id), isNotNull(entry.drawPosition))),
    ).toHaveLength(0);

    expect(await runDraw(mail, after)).toMatchObject({ ok: true, entries: 4 });
    const page = await results.loader(
      routeArgs(get(`/d/${row.slug}/results`), createAppContext().context, { slug: row.slug }),
    );
    expect(page.result?.order).toHaveLength(4);
  });

  it("lets two draws race, and only one wins", async () => {
    const row = await closedDrawing({ quantity: 1, confirmed: 3 });
    const first = mailContext();
    const second = mailContext();
    const outcomes = await Promise.all([runDraw(first.mail, row), runDraw(second.mail, row)]);
    expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
    expect(first.sent.length + second.sent.length).toBe(1);
  });

  it("publishes the seed only after the draw", async () => {
    const row = await closedDrawing({ quantity: 1, confirmed: 2 });
    const { context } = createAppContext();
    const args = () => routeArgs(get(`/d/${row.slug}/results`), context, { slug: row.slug });
    expect((await results.loader(args())).drawing.seed).toBeNull();
    await runDraw(mailContext().mail, row);
    const page = await results.loader(args());
    expect(page.drawing.seed).toBe(row.seed);
    expect(page.result?.order).toHaveLength(2);
    expect(JSON.stringify(page)).not.toMatch(/@example\.test|Entrant/);
  });

  it("can send pickup emails again after a failure, with the same codes", async () => {
    const row = await closedDrawing({ quantity: 2, confirmed: 2 });
    const failing = mailContext(true);
    expect(await runDraw(failing.mail, row)).toMatchObject({ ok: true, emailed: 0, emailFailed: true });
    const retry = mailContext();
    expect(await sendPickupEmails(retry.mail, await reload(row.id))).toEqual({ sent: 2, failed: false });
    const again = mailContext();
    expect(await sendPickupEmails(again.mail, await reload(row.id))).toEqual({ sent: 0, failed: false });
    const code = codeFrom(retry.sent[0]?.text ?? "");
    expect(await lookupPickup(retry.mail, await reload(row.id), code)).toMatchObject({ ok: true });
  });

  it("draws and notifies more winners than one email batch or one statement holds", async () => {
    const row = await closedDrawing({ quantity: 120, confirmed: 125 });
    const { mail, sent } = mailContext();
    expect(await runDraw(mail, row)).toMatchObject({ ok: true, winners: 120, emailed: 120, emailFailed: false });
    expect(sent).toHaveLength(120);
    expect(await sendPickupEmails(mail, await reload(row.id))).toEqual({ sent: 0, failed: false });
  });
});

describe("pickup and release", () => {
  it("marks a code picked up once, and refuses wrong codes", async () => {
    const row = await closedDrawing({ quantity: 1, confirmed: 2 });
    const { mail, sent } = mailContext();
    await runDraw(mail, row);
    const code = codeFrom(sent[0]?.text ?? "");
    const drawn = await reload(row.id);

    const early = drawn.pickupStartsAt.getTime() - 1;
    expect(await lookupPickup(mail, drawn, code, early)).toEqual({ ok: false, error: "Pickup hasn't started yet." });
    expect(await markPickedUp(mail, drawn, code, early)).toMatchObject({ ok: false });
    expect(await lookupPickup(mail, drawn, "ZZZZ-ZZZZ")).toMatchObject({ ok: false });
    const found = await lookupPickup(mail, drawn, code.toLowerCase().replace("-", " "));
    expect(found).toMatchObject({ ok: true, status: "won", state: "OH" });
    expect(await markPickedUp(mail, drawn, code)).toMatchObject({ ok: true });
    expect(await markPickedUp(mail, drawn, code)).toMatchObject({ ok: false });
    expect(await lookupPickup(mail, drawn, code)).toMatchObject({ ok: true, status: "picked_up" });
  });

  it("releases an unclaimed win after its deadline to the next alternates, in draw order", async () => {
    const row = await closedDrawing({ quantity: 1, confirmed: 3 });
    const { mail, sent } = mailContext();
    await runDraw(mail, row);
    const drawn = await reload(row.id);
    const { order } = await drawResult(mail.db, drawn);
    const [winner, firstAlternate, secondAlternate] = order as [string, string, string];

    // Not before the deadline.
    expect(await releaseWin(mail, drawn, winner)).toMatchObject({ ok: false });

    const afterWindow = drawn.pickupEndsAt.getTime() + 1;
    expect(await releaseWin(mail, drawn, winner, afterWindow)).toEqual({
      ok: true,
      offeredTo: firstAlternate,
      emailFailed: false,
    });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.text).toContain("next on the alternates list");
    // The alternate's window starts at the release, so a resend later says the same thing.
    expect(sent[1]?.text).toContain(`Pick up: ${formatInZone(afterWindow, TZ)} to`);
    const offered = await mail.db.select().from(entry).where(eq(entry.id, firstAlternate)).get();
    expect(offered).toMatchObject({ winStatus: "won" });
    expect(offered?.pickupDeadline?.getTime()).toBe(afterWindow + ALTERNATE_PICKUP_DAYS * DAY_MS);
    // The released winner's code no longer works.
    expect(await lookupPickup(mail, drawn, codeFrom(sent[0]?.text ?? ""))).toMatchObject({ ok: false });

    const later = afterWindow + ALTERNATE_PICKUP_DAYS * DAY_MS + 1;
    expect(await releaseWin(mail, drawn, firstAlternate, later)).toMatchObject({ offeredTo: secondAlternate });
    expect(await releaseWin(mail, drawn, secondAlternate, later + ALTERNATE_PICKUP_DAYS * DAY_MS + 1)).toMatchObject({
      ok: true,
      offeredTo: null,
    });
  });

  it("derives new codes from PICKUP_CODE_SECRET, and keeps codes issued under the old secret working", async () => {
    const { mail, sent } = mailContext();
    expect(mail.secrets.current).not.toBe(mail.secrets.legacy);

    // Drawn after the change: the code comes from PICKUP_CODE_SECRET, not BETTER_AUTH_SECRET.
    const fresh = await closedDrawing({ quantity: 1, confirmed: 2 });
    await runDraw(mail, fresh);
    const freshDrawn = await reload(fresh.id);
    expect(freshDrawn.pickupCodeVersion).toBe(PICKUP_CODE_VERSION);
    const [freshWinner] = (await drawResult(mail.db, freshDrawn)).order;
    const freshCode = codeFrom(sent[0]?.text ?? "");
    expect(freshCode.replace("-", "")).toBe(await pickupCodeFor(mail.secrets.current, freshWinner as string));
    expect(freshCode.replace("-", "")).not.toBe(await pickupCodeFor(mail.secrets.legacy, freshWinner as string));

    // Drawn before the change: a version-1 drawing whose winner holds a code from BETTER_AUTH_SECRET.
    const old = await closedDrawing({ quantity: 1, confirmed: 3 });
    await runDraw(mail, old);
    const { order } = await drawResult(mail.db, await reload(old.id));
    const [winner, alternate] = order as [string, string];
    const oldCode = await pickupCodeFor(mail.secrets.legacy, winner);
    await mail.db.update(drawing).set({ pickupCodeVersion: 1 }).where(eq(drawing.id, old.id));
    await mail.db
      .update(entry)
      .set({ pickupCodeHash: await pickupCodeHash(mail.secrets.legacy, old.id, oldCode) })
      .where(eq(entry.id, winner));
    const oldDrawn = await reload(old.id);
    expect(await lookupPickup(mail, oldDrawn, oldCode)).toMatchObject({ ok: true, entryId: winner });

    // A code for one of its alternates sent after the change also comes from the old secret, like the rest.
    const before = sent.length;
    await releaseWin(mail, oldDrawn, winner, oldDrawn.pickupEndsAt.getTime() + 1);
    const alternateCode = codeFrom(sent[before]?.text ?? "");
    expect(alternateCode.replace("-", "")).toBe(await pickupCodeFor(mail.secrets.legacy, alternate));
    expect(await lookupPickup(mail, oldDrawn, alternateCode)).toMatchObject({ ok: true, entryId: alternate });
  });

  it("refuses a release more than 7 days after pickup ends, with a message for the shop", async () => {
    const a = await ownerA;
    const row = await closedDrawing({ quantity: 1, confirmed: 2, pickupEndedDaysAgo: RELEASE_DAYS_AFTER_PICKUP + 1 });
    await runDraw(mailContext().mail, row, row.closesAt.getTime() + HOUR);
    const { order } = await drawResult(createAppContext().app.db, await reload(row.id));
    const { context } = createAppContext();
    const params = { id: row.id };
    const page = await detail.loader(routeArgs(get(`/shop/drawings/${row.id}`, a.cookie), context, params));
    expect(page.drawing.releaseOpen).toBe(false);
    expect(page.winners[0]?.canRelease).toBe(false);
    const refused = await detail.action(
      routeArgs(
        post(`/shop/drawings/${row.id}`, { intent: "release", entryId: order[0] ?? "" }, a.cookie),
        context,
        params,
      ),
    );
    expect(refused).toMatchObject({
      init: { status: 409 },
      data: { error: expect.stringContaining("only until 7 days after pickup ends") as string },
    });
  });

  it("flags entries that share a name, however it's spelled, in the shop's list and CSV", async () => {
    const a = await ownerA;
    const row = await closedDrawing({ quantity: 1, confirmed: 4 });
    const { app, context } = createAppContext();
    const set = (i: number, name: string) =>
      app.db
        .update(entry)
        .set({ name })
        .where(eq(entry.email, `e${i}-${row.slug}@example.test`));
    await set(0, "José  O'Neil");
    await set(1, "jose oneil");
    await set(2, "JOSE O'NEIL");
    await runDraw(mailContext().mail, row);
    const rows = await resultRows(app.db, await reload(row.id));
    const byName = (name: string) => rows.find((r) => r.name === name)?.sameName;
    expect(byName("José  O'Neil")).toBe(2);
    expect(byName("jose oneil")).toBe(2);
    expect(byName("Entrant 3")).toBe(0);
    expect(resultsCsv(rows)).toContain('"entries_with_same_name"');
    expect(resultsCsv(rows)).toContain('"3"\r\n');

    const page = await detail.loader(routeArgs(get(`/shop/drawings/${row.id}`, a.cookie), context, { id: row.id }));
    expect(page.counts.sharingAName).toBe(3);
    expect(page.winners[0]?.sameName).toBe(rows[0]?.sameName);
  });

  it("exports every counted entry in draw order, defused for spreadsheets", async () => {
    const a = await ownerA;
    const row = await closedDrawing({ quantity: 1, confirmed: 2 });
    const { app, context } = createAppContext();
    await app.db
      .update(entry)
      .set({ name: "=HYPERLINK(1)" })
      .where(eq(entry.email, `e0-${row.slug}@example.test`));
    await runDraw(mailContext().mail, row);
    const response = await csv.loader(
      routeArgs(get(`/shop/drawings/${row.id}/results.csv`, a.cookie), context, { id: row.id }),
    );
    const body = await response.text();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.trim().split("\r\n")).toHaveLength(3);
    expect(body).toContain(`"'=HYPERLINK(1)"`);
    expect(body).not.toContain("unconfirmed-");
    // Response.text() drops the byte order mark that makes Excel read UTF-8.
    expect(resultsCsv(await resultRows(app.db, await reload(row.id)))).toBe(`\uFEFF${body}`);
  });
});
