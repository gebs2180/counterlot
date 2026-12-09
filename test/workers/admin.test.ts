import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { pageView, waitlist } from "~/db/schema";
import { waitlistCsv } from "~/lib/admin.server";
import { getAuth } from "~/lib/auth.server";
import * as admin from "~/routes/admin";
import * as csv from "~/routes/admin.waitlist-csv";

import { buildAdminSql } from "../../scripts/lib/admin-sql";
import { APP_URL, createAppContext, createSignedInUser, get, post, routeArgs, thrownBy } from "./helpers";

// vitest.config.ts lists this address in ADMIN_EMAILS.
const ADMIN = "admin@example.test";
const owner = createSignedInUser(ADMIN, "Owner");

describe("admin access", () => {
  it("tells other signed-in users the pages don't exist, for reads and writes", async () => {
    const other = await createSignedInUser("someone@example.test");
    const { context, app } = createAppContext();
    await app.db.insert(waitlist).values({ id: "keep", email: "keep@shop.test", utmSource: "ads" });
    for (const run of [
      () => admin.loader(routeArgs(get("/admin", other.cookie), context)),
      () => admin.action(routeArgs(post("/admin", { intent: "delete", id: "keep" }, other.cookie), context)),
      () => csv.loader(routeArgs(get("/admin/waitlist.csv", other.cookie), context)),
    ]) {
      expect(await thrownBy(run)).toMatchObject({ init: { status: 404 } });
    }
    expect(await app.db.select().from(waitlist).where(eq(waitlist.id, "keep"))).toHaveLength(1);
  });

  it("shows the owner views, signups and rows by source", async () => {
    const { cookie } = await owner;
    const { context, app } = createAppContext();
    await app.db.insert(pageView).values([
      { day: "2026-12-05", utmSource: "ads", views: 30 },
      { day: "2026-12-06", utmSource: "ads", views: 20 },
    ]);
    await app.db.insert(waitlist).values({ email: "counted@shop.test", utmSource: "direct-note" });
    const result = await admin.loader(routeArgs(get("/admin", cookie), context));
    expect(result.stats).toContainEqual({ source: "ads", views: 50, signups: 1 });
    expect(result.stats).toContainEqual({ source: "direct-note", views: 0, signups: 1 });
    expect(result.rows.map((row) => row.email)).toContain("counted@shop.test");
  });

  it("deletes a row only for a form sent from this origin", async () => {
    const { cookie } = await owner;
    const { context, app } = createAppContext();
    await app.db.insert(waitlist).values({ id: "gone", email: "gone@shop.test", utmSource: "none" });
    const remaining = () => app.db.select().from(waitlist).where(eq(waitlist.id, "gone"));

    const sibling = new Request(`${APP_URL}/admin`, {
      method: "POST",
      body: new URLSearchParams({ intent: "delete", id: "gone" }),
      headers: { Cookie: cookie, Origin: "https://other.autoshed.app" },
    });
    expect(await admin.action(routeArgs(sibling, context))).toMatchObject({ init: { status: 403 } });
    expect(await remaining()).toHaveLength(1);

    await admin.action(routeArgs(post("/admin", { intent: "delete", id: "gone" }, cookie), context));
    expect(await remaining()).toHaveLength(0);
  });

  it("exports a CSV that spreadsheets won't run", async () => {
    const { cookie } = await owner;
    const { context, app } = createAppContext();
    await app.db
      .insert(waitlist)
      .values({ email: "csv@shop.test", shopName: '=HYPERLINK("x")', city: "A, B", utmSource: "ads" });
    const response = await csv.loader(routeArgs(get("/admin/waitlist.csv", cookie), context));
    expect(response.headers.get("Content-Disposition")).toContain("waitlist.csv");
    const body = await response.text();
    expect(body).toContain('"csv@shop.test","\'=HYPERLINK(""x"")","A, B"');
  });

  // Full-width =, +, - and @ too: some spreadsheets read them as formula starts.
  it.each(["+1", "-1", "@x", "  =1", "\t1", "＝1", "＋1", "－1", "＠x"])("defuses %j", (value) => {
    const row = {
      id: "i",
      email: "a@b.test",
      shopName: value,
      city: null,
      utmSource: "ads",
      createdAt: new Date(0),
    };
    expect(waitlistCsv([row])).toContain(`"'${value}"`);
  });
});

describe("the account scripts/create-admin.ts makes", () => {
  it("can sign in while public sign-up is off, and a rerun replaces its password", async () => {
    const { app } = createAppContext();
    const auth = getAuth(app);
    const { hashPassword } = await import("better-auth/crypto");
    const make = async (password: string) => {
      const sql = buildAdminSql({
        email: " New.Owner@Example.Test ",
        passwordHash: await hashPassword(password),
        now: 1,
      });
      for (const statement of sql.trim().split("\n")) await app.env.DB.prepare(statement).run();
    };
    const signIn = async (password: string) =>
      (await auth.api.signInEmail({ body: { email: "new.owner@example.test", password }, asResponse: true })).status;

    await make("first-password-0000");
    expect(await signIn("first-password-0000")).toBe(200);
    await make("second-password-000");
    expect(await signIn("first-password-0000")).toBe(401);
    expect(await signIn("second-password-000")).toBe(200);
  });
});

describe("the CSV file", () => {
  it("starts with a byte order mark, for Excel", () => {
    expect(waitlistCsv([]).codePointAt(0)).toBe(0xfeff);
  });

  it("has one column per stored field, and no question column", () => {
    expect(waitlistCsv([]).trim()).toBe('"joined_at_utc","email","shop_name","city","source"');
  });
});
