/** Entering a drawing: every eligibility refusal, the age gate, one entry per email, and confirmation. */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { drawing, entry, formRateLimit, shop } from "~/db/schema";
import { ageOn } from "~/lib/age";
import { DAY_MS } from "~/lib/drawings";
import { createDrawing } from "~/lib/drawings.server";
import { AGE_REFUSAL, ageRefusalCookieName, confirmEntry, ENTRY_LIMITS, submitEntry } from "~/lib/entries.server";
import { clientKey } from "~/lib/rate-limit.server";
import type { Drawing } from "~/lib/shop.server";
import { normalizeExcluded } from "~/lib/states";
import { wallTime } from "~/lib/zoned-time";
import * as entryPage from "~/routes/d.$slug";

import { APP_URL, createAppContext, createShopAccount, get, recordingMailer, routeArgs } from "./helpers";

const HOUR = 60 * 60 * 1000;
let ip = 0;
let open: Drawing;
let scheduled: Drawing;
let closed: Drawing;

async function makeDrawing(opensIn: number, closesIn: number, excluded: string[] = []) {
  const { app } = createAppContext();
  const owner = await app.db.select().from(shop).get();
  if (!owner) throw new Error("no shop");
  const now = Date.now();
  return createDrawing(app.db, owner, {
    productName: "Booster box",
    quantity: 2,
    opensAt: new Date(now + opensIn),
    closesAt: new Date(now + closesIn),
    pickupStartsAt: new Date(now + closesIn + HOUR),
    pickupEndsAt: new Date(now + closesIn + 3 * DAY_MS),
    excludedStates: normalizeExcluded(excluded),
  });
}

beforeAll(async () => {
  await createShopAccount("owner@entries.test");
  open = await makeDrawing(-HOUR, DAY_MS, ["CA"]);
  scheduled = await makeDrawing(HOUR, DAY_MS);
  closed = await makeDrawing(-2 * DAY_MS, -HOUR);
});

const ADULT = { birthYear: "1990", birthMonth: "6", birthDay: "15" };

/** A date of birth `years` (and `days`) before today's date where the test shop is (New York). */
function yearsAgo(years: number, days = 0) {
  const date = wallTime(Date.now() - days * DAY_MS, "America/New_York");
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return {
    birthYear: String(date.getUTCFullYear()),
    birthMonth: String(date.getUTCMonth() + 1),
    birthDay: String(date.getUTCDate()),
  };
}

async function enter(
  fields: Record<string, string>,
  drawing = open,
  options: { ip?: string; fail?: boolean; cookie?: string } = {},
) {
  const { app } = createAppContext();
  const { mailer, sent } = recordingMailer({ fail: options.fail });
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  const request = new Request(`${APP_URL}/d/${drawing.slug}`, {
    method: "POST",
    headers: {
      "cf-connecting-ip": options.ip ?? `198.51.100.${++ip}`,
      Origin: APP_URL,
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
  });
  const result = await submitEntry(app, mailer, request, form, drawing);
  return { result, sent, cookies: app.responseHeaders.getSetCookie() };
}

const entriesFor = (email: string, drawing = open) =>
  createAppContext()
    .app.db.select()
    .from(entry)
    .where(eq(entry.email, email))
    .then((rows) => rows.filter((row) => row.drawingId === drawing.id));

const tokenFrom = (text: string) => /token=([0-9a-f]{64})/.exec(text)?.[1] ?? "";

describe("eligibility", () => {
  it("takes an adult from an eligible state and emails a confirmation link", async () => {
    const { result, sent } = await enter({ email: " Ann@Example.Test ", name: "Ann Lee", state: "OH", ...ADULT });
    expect(result).toEqual({ entered: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("ann@example.test");
    expect(tokenFrom(sent[0]?.text ?? "")).toHaveLength(64);
    const [row] = await entriesFor("ann@example.test");
    expect(row).toMatchObject({ name: "Ann Lee", state: "OH", confirmedAt: null });
  });

  it.each(["NY", "FL", "RI"])("refuses residents of %s, which every drawing excludes", async (state) => {
    const email = `res-${state}@example.test`;
    const { result, sent } = await enter({ email, name: "Pat", state, ...ADULT });
    expect(result).toMatchObject({ entered: false, status: 403 });
    expect(sent).toHaveLength(0);
    expect(await entriesFor(email)).toHaveLength(0);
  });

  it("refuses residents of a state the shop excluded", async () => {
    const { result } = await enter({ email: "cal@example.test", name: "Cal", state: "CA", ...ADULT });
    expect(result).toMatchObject({ entered: false, status: 403 });
    expect(result.entered ? "" : result.error).toContain("California");
    expect(await entriesFor("cal@example.test")).toHaveLength(0);
  });

  it("refuses a state that isn't one", async () => {
    const { result } = await enter({ email: "xx@example.test", name: "X", state: "XX", ...ADULT });
    expect(result).toMatchObject({ entered: false, status: 400 });
  });

  it("refuses under-18s with neutral words and stores nothing", async () => {
    const email = "teen@example.test";
    const { result, sent } = await enter({ email, name: "Teen", state: "OH", ...yearsAgo(18, -1) });
    expect(result).toMatchObject({ entered: false, status: 403, error: AGE_REFUSAL });
    expect(sent).toHaveLength(0);
    expect(await entriesFor(email)).toHaveLength(0);
  });

  it("sets a day-long, per-drawing cookie on an age refusal that holds no date of birth", async () => {
    const { cookies } = await enter({ email: "teen2@example.test", name: "Teen", state: "OH", ...yearsAgo(17) });
    expect(cookies).toEqual([`${ageRefusalCookieName(open.slug)}=1; Path=/d; Max-Age=86400; HttpOnly; SameSite=Lax`]);
    expect(cookies[0]).not.toMatch(/20\d\d|19\d\d/);
  });

  it("refuses that browser's next try at the drawing, even with an adult date, and says the same words", async () => {
    const { cookies } = await enter({ email: "retry@example.test", name: "R", state: "OH", ...yearsAgo(12) });
    const cookie = (cookies[0] ?? "").split(";")[0] ?? "";
    expect(cookie).toBe(`${ageRefusalCookieName(open.slug)}=1`);

    const again = await enter({ email: "retry@example.test", name: "R", state: "OH", ...ADULT }, open, {
      cookie: `other=x; ${cookie}`,
    });
    expect(again.result).toEqual({ entered: false, status: 403, error: AGE_REFUSAL, values: {} });
    expect(again.sent).toHaveLength(0);
    expect(await entriesFor("retry@example.test")).toHaveLength(0);

    // Another drawing's form, and a browser without the cookie, are unaffected.
    const elsewhere = await makeDrawing(-HOUR, DAY_MS);
    const other = await enter({ email: "retry@example.test", name: "R", state: "OH", ...ADULT }, elsewhere, {
      cookie,
    });
    expect(other.result).toEqual({ entered: true });
  });

  it("takes someone on their 18th birthday", async () => {
    const { result } = await enter({ email: "bday@example.test", name: "B", state: "OH", ...yearsAgo(18) });
    expect(result).toEqual({ entered: true });
  });

  it("counts age by the date where the shop is, not the UTC date", () => {
    // 9 PM in New York on Dec 5 is already Dec 6 in UTC; someone born Dec 6, 2008 turns 18 tomorrow there.
    const evening = Date.UTC(2026, 11, 6, 2, 0);
    const birth = { year: 2008, month: 12, day: 6 };
    expect(ageOn(birth, new Date(evening))).toBe(18);
    expect(ageOn(birth, wallTime(evening, "America/New_York"))).toBe(17);
  });

  it("stores nothing at all for under-13s, not even a rate-limit counter, and echoes nothing back", async () => {
    const { app } = createAppContext();
    const before = await app.db.select().from(formRateLimit);
    const { result, sent } = await enter({ email: "kid@example.test", name: "Kid", state: "OH", ...yearsAgo(12) });
    expect(result).toEqual({ entered: false, status: 403, error: AGE_REFUSAL, values: {} });
    expect(sent).toHaveLength(0);
    expect(await entriesFor("kid@example.test")).toHaveLength(0);
    expect(await app.db.select().from(formRateLimit)).toEqual(before);
  });

  it("asks again for a date of birth that doesn't exist, without echoing it", async () => {
    const { result } = await enter({
      email: "d@example.test",
      name: "D",
      state: "OH",
      birthYear: "1990",
      birthMonth: "2",
      birthDay: "30",
    });
    expect(result).toMatchObject({ entered: false, status: 400, error: "Enter your date of birth." });
    expect(result.entered ? null : result.values).not.toHaveProperty("birthYear");
  });

  it("refuses entries before the drawing opens and after it closes", async () => {
    for (const drawing of [scheduled, closed]) {
      const { result } = await enter({ email: "early@example.test", name: "E", state: "OH", ...ADULT }, drawing);
      expect(result).toMatchObject({ entered: false, status: 409 });
    }
  });

  it("stores nothing when the honeypot is filled, but looks successful", async () => {
    const { result, sent } = await enter({
      email: "bot@example.test",
      name: "Bot",
      state: "OH",
      hp_check: "x",
      ...ADULT,
    });
    expect(result).toEqual({ entered: true });
    expect(sent).toHaveLength(0);
    expect(await entriesFor("bot@example.test")).toHaveLength(0);
  });

  it("ignores anything else a form sends, such as a bonus entry or a receipt", async () => {
    await enter({ email: "extra@example.test", name: "Ex", state: "OH", bonusEntries: "10", receipt: "123", ...ADULT });
    const rows = await entriesFor("extra@example.test");
    expect(rows).toHaveLength(1);
  });
});

describe("one entry per email", () => {
  it("keeps one row per address: a second try before confirming sends a new link, after confirming nothing", async () => {
    const email = "once@example.test";
    const first = await enter({ email, name: "First", state: "OH", ...ADULT });
    const second = await enter({ email: "ONCE@example.test", name: "Second", state: "PA", ...ADULT });
    expect(second.result).toEqual({ entered: true });
    expect(await entriesFor(email)).toHaveLength(1);
    expect((await entriesFor(email))[0]).toMatchObject({ name: "Second", state: "PA" });

    // The first link no longer works; the second does.
    const { app } = createAppContext();
    expect(await confirmEntry(app, open, tokenFrom(first.sent[0]?.text ?? ""))).toMatchObject({ ok: false });
    const confirmed = await confirmEntry(app, open, tokenFrom(second.sent[0]?.text ?? ""));
    expect(confirmed).toMatchObject({ ok: true, already: false });

    const third = await enter({ email, name: "Third", state: "OH", ...ADULT });
    expect(third.result).toEqual({ entered: true });
    expect(third.sent).toHaveLength(0);
    const rows = await entriesFor(email);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("Second");
    expect(rows[0]?.confirmedAt).toBeInstanceOf(Date);
  });

  const rowsForInbox = (inbox: string) =>
    createAppContext()
      .app.db.select()
      .from(entry)
      .where(eq(entry.normalizedEmail, inbox))
      .then((rows) => rows.filter((row) => row.drawingId === open.id));

  it("treats Gmail dots, +tags, googlemail.com and case as one inbox, and mails the spelling typed", async () => {
    const first = await enter({ email: "Kim.Lee+box@Gmail.com", name: "Kim", state: "OH", ...ADULT });
    const second = await enter({ email: "kimlee@googlemail.com", name: "Kim Lee", state: "OH", ...ADULT });
    expect(second.result).toEqual(first.result);
    expect(second.sent[0]?.to).toBe("kimlee@googlemail.com");
    const rows = await rowsForInbox("kimlee@gmail.com");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: "kim.lee+box@gmail.com", name: "Kim Lee" });

    const { app } = createAppContext();
    expect(await confirmEntry(app, open, tokenFrom(second.sent[0]?.text ?? ""))).toMatchObject({ ok: true });
    const third = await enter({ email: "K.I.M.L.E.E@gmail.com", name: "Again", state: "OH", ...ADULT });
    expect(third.result).toEqual(first.result);
    expect(third.sent).toHaveLength(0);
    expect(await rowsForInbox("kimlee@gmail.com")).toHaveLength(1);
  });

  it("treats a +tag at any domain as the same inbox", async () => {
    await enter({ email: "Pat+one@Shop.Test", name: "Pat", state: "OH", ...ADULT });
    const again = await enter({ email: "pat@shop.test", name: "Pat", state: "OH", ...ADULT });
    expect(again.result).toEqual({ entered: true });
    expect(await rowsForInbox("pat@shop.test")).toHaveLength(1);
  });

  it("keeps dotted addresses at other domains as different entrants", async () => {
    await enter({ email: "lee.ann@shop.test", name: "Lee", state: "OH", ...ADULT });
    await enter({ email: "leeann@shop.test", name: "Lee", state: "OH", ...ADULT });
    expect(await rowsForInbox("lee.ann@shop.test")).toHaveLength(1);
    expect(await rowsForInbox("leeann@shop.test")).toHaveLength(1);
  });

  it("handles a repeat of an older entry that has no inbox key", async () => {
    // Rows from before migration 0005 whose inbox another row already held were left without a key.
    const { app } = createAppContext();
    await app.db.insert(entry).values({ drawingId: open.id, email: "old@shop.test", name: "Old", state: "OH" });
    await app.db.insert(entry).values({
      drawingId: open.id,
      email: "old+1@shop.test",
      normalizedEmail: "old@shop.test",
      name: "Old",
      state: "OH",
    });
    // The keyed row holds the inbox, so a repeat of the unkeyed spelling updates that row instead of failing.
    const again = await enter({ email: "old@shop.test", name: "Old again", state: "OH", ...ADULT });
    expect(again.result).toEqual({ entered: true });
    expect(await entriesFor("old@shop.test")).toHaveLength(1);
    expect(await rowsForInbox("old@shop.test")).toMatchObject([{ email: "old+1@shop.test", name: "Old again" }]);
  });

  it("counts every spelling of an inbox against one per-address limit", async () => {
    const spellings = ["sam@gmail.com", "s.am@gmail.com", "sa.m+1@googlemail.com"];
    for (const email of spellings) {
      expect((await enter({ email, name: "S", state: "OH", ...ADULT })).result).toEqual({ entered: true });
    }
    expect((await enter({ email: "SAM+2@gmail.com", name: "S", state: "OH", ...ADULT })).result).toMatchObject({
      status: 429,
    });
  });

  it("limits tries per address", async () => {
    const email = "spam@example.test";
    for (let i = 0; i < ENTRY_LIMITS.perAddressPerHour; i += 1) {
      expect((await enter({ email, name: "S", state: "OH", ...ADULT })).result).toEqual({ entered: true });
    }
    expect((await enter({ email, name: "S", state: "OH", ...ADULT })).result).toMatchObject({ status: 429 });
  });

  it("limits tries per network", async () => {
    const network = "203.0.113.200";
    const { app } = createAppContext();
    // Fill the network's counter to one below the limit without hundreds of real entries.
    const key = await clientKey(
      new Request(APP_URL, { headers: { "cf-connecting-ip": network } }),
      app.config.authSecret,
      "entry",
    );
    await app.db
      .insert(formRateLimit)
      .values({ key, count: ENTRY_LIMITS.perNetworkPerHour - 1, windowStart: new Date() });
    const ok = await enter({ email: "net-first@example.test", name: "N", state: "OH", ...ADULT }, open, {
      ip: network,
    });
    expect(ok.result).toEqual({ entered: true });
    const { result } = await enter({ email: "net-last@example.test", name: "N", state: "OH", ...ADULT }, open, {
      ip: network,
    });
    expect(result).toMatchObject({ status: 429 });
  });

  it("takes a release night's crowd on the shop's Wi-Fi: 150 entries from one network to one drawing", async () => {
    const night = await makeDrawing(-HOUR, DAY_MS);
    const wifi = "192.0.2.77";
    for (let i = 0; i < 150; i += 1) {
      const { result } = await enter(
        { email: `crowd${i}@example.test`, name: `C ${i}`, state: "OH", ...ADULT },
        night,
        {
          ip: wifi,
        },
      );
      expect(result, `entry ${i}`).toEqual({ entered: true });
    }
    const rows = await createAppContext().app.db.select().from(entry).where(eq(entry.drawingId, night.id));
    expect(rows).toHaveLength(150);
  });

  it("says so when the confirmation email can't be sent", async () => {
    const { result } = await enter({ email: "down@example.test", name: "D", state: "OH", ...ADULT }, open, {
      fail: true,
    });
    expect(result).toMatchObject({ entered: false, status: 503 });
  });
});

describe("confirming", () => {
  it("confirms once, and says so again for a second click", async () => {
    const { sent } = await enter({ email: "conf@example.test", name: "C", state: "OH", ...ADULT });
    const token = tokenFrom(sent[0]?.text ?? "");
    const { app } = createAppContext();
    const first = await confirmEntry(app, open, token);
    expect(first).toMatchObject({ ok: true, already: false });
    expect(await confirmEntry(app, open, token)).toEqual({ ...first, already: true });
  });

  it("refuses a made-up token or another drawing's token", async () => {
    const { sent } = await enter({ email: "other@example.test", name: "O", state: "OH", ...ADULT });
    const { app } = createAppContext();
    expect(await confirmEntry(app, open, "f".repeat(64))).toMatchObject({ ok: false });
    expect(await confirmEntry(app, closed, tokenFrom(sent[0]?.text ?? ""))).toMatchObject({ ok: false });
  });

  it("refuses to confirm once the drawing has been drawn, even from a page that loaded while it was open", async () => {
    const row = await makeDrawing(-HOUR, DAY_MS);
    const { sent } = await enter({ email: "racer@example.test", name: "R", state: "OH", ...ADULT }, row);
    const { app } = createAppContext();
    // The draw claimed the drawing after `row` was read: confirmEntry's phase check still sees it open.
    await app.db.update(drawing).set({ drawnAt: new Date() }).where(eq(drawing.id, row.id));
    const result = await confirmEntry(app, row, tokenFrom(sent[0]?.text ?? ""));
    expect(result).toEqual({ ok: false, error: "Entries have closed, so this entry can't count." });
    expect((await entriesFor("racer@example.test", row))[0]?.confirmedAt).toBeNull();
  });

  it("refuses to confirm once the stored close has passed, whatever the stale row says", async () => {
    const row = await makeDrawing(-HOUR, DAY_MS);
    const { sent } = await enter({ email: "stale@example.test", name: "S", state: "OH", ...ADULT }, row);
    const { app } = createAppContext();
    await app.db
      .update(drawing)
      .set({ closesAt: new Date(Date.now() - 1000) })
      .where(eq(drawing.id, row.id));
    const result = await confirmEntry(app, row, tokenFrom(sent[0]?.text ?? ""));
    expect(result).toMatchObject({ ok: false });
    expect((await entriesFor("stale@example.test", row))[0]?.confirmedAt).toBeNull();
  });

  it("refuses to confirm once entries have closed", async () => {
    const { sent } = await enter({ email: "late@example.test", name: "L", state: "OH", ...ADULT });
    const { app } = createAppContext();
    const result = await confirmEntry(app, open, tokenFrom(sent[0]?.text ?? ""), open.closesAt.getTime() + 1);
    expect(result).toMatchObject({ ok: false });
    expect((await entriesFor("late@example.test"))[0]?.confirmedAt).toBeNull();
  });
});

describe("the public entry page", () => {
  it("shows the hash but never the seed before the draw", async () => {
    const { context } = createAppContext();
    const page = await entryPage.loader(routeArgs(get(`/d/${open.slug}`), context, { slug: open.slug }));
    expect(page.drawing.seedHash).toBe(open.seedHash);
    expect(page.drawing.seed).toBeNull();
    expect(JSON.stringify(page)).not.toContain(open.seed);
  });

  it("answers 404 for an unknown drawing", async () => {
    const { context } = createAppContext();
    await expect(entryPage.loader(routeArgs(get("/d/nope"), context, { slug: "nope" }))).rejects.toMatchObject({
      init: { status: 404 },
    });
  });
});
