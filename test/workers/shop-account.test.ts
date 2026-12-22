/** The account scripts/create-shop.ts makes: a shop with no password that sets one through "Forgot password". */
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { account, shop, user, verification } from "~/db/schema";
import { getAuth } from "~/lib/auth.server";
import { findShopForUser } from "~/lib/shop.server";
import * as dashboard from "~/routes/dashboard";

import { buildShopSql } from "../../scripts/lib/shop-sql";
import { APP_URL, createAppContext, createSignedInUser, get, routeArgs, thrownBy, testEnv } from "./helpers";

const INPUT = {
  email: " Owner@Corner.Test ",
  name: "Corner Cards",
  city: "Columbus",
  state: "OH",
  pickupAddress: "1 Main St",
  contactEmail: "hello@corner.test",
  timeZone: "America/New_York",
};

async function run(sql: string) {
  const { app } = createAppContext();
  for (const statement of sql.trim().split("\n")) await app.env.DB.prepare(statement).run();
}

describe("shop:create", () => {
  it("creates a confirmed user and profile, and a rerun updates the profile", async () => {
    await run(buildShopSql({ ...INPUT, now: 1 }));
    await run(buildShopSql({ ...INPUT, name: "Corner Cards & Games", now: 2 }));
    const { app } = createAppContext();
    const owner = await app.db.select().from(user).where(eq(user.email, "owner@corner.test")).get();
    expect(owner?.emailVerified).toBe(true);
    const profiles = await app.db.select().from(shop);
    expect(profiles.filter((p) => p.userId === owner?.id)).toHaveLength(1);
    expect(await findShopForUser(app.db, owner?.id ?? "")).toMatchObject({
      name: "Corner Cards & Games",
      contactEmail: "hello@corner.test",
      termsAcceptedAt: null,
    });
  });

  it("lets the shop set a password with a reset link, with public sign-up off, then sign in", async () => {
    await run(buildShopSql({ ...INPUT, email: "reset@corner.test", now: 3 }));
    const { app } = createAppContext(testEnv({ PUBLIC_SIGNUP: "false" }));
    const auth = getAuth(app);
    const json = (body: unknown) => ({
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: APP_URL },
      body: JSON.stringify(body),
    });
    const asked = await auth.handler(
      new Request(
        `${APP_URL}/api/auth/request-password-reset`,
        json({ email: "reset@corner.test", redirectTo: "/reset-password" }),
      ),
    );
    expect(asked.status).toBe(200);
    const token = (await app.db.select().from(verification))
      .map((row) => row.identifier)
      .find((identifier) => identifier.startsWith("reset-password:"))
      ?.slice("reset-password:".length);
    expect(token).toBeTruthy();
    const password = "a-long-enough-shop-password";
    const reset = await auth.handler(
      new Request(`${APP_URL}/api/auth/reset-password`, json({ token, newPassword: password })),
    );
    expect(reset.status).toBe(200);
    const signIn = await auth.api.signInEmail({ body: { email: "reset@corner.test", password }, asResponse: true });
    expect(signIn.status).toBe(200);
  });

  it("drops the password of an account nobody confirmed, and keeps a confirmed one's", async () => {
    const { app } = createAppContext();
    const auth = getAuth(app);
    const email = "started@corner.test";
    const signIn = async (password: string) =>
      (await auth.api.signInEmail({ body: { email, password }, asResponse: true })).status;
    const welcomeDue = async () => {
      const owner = await app.db.select().from(user).where(eq(user.email, email)).get();
      return (await findShopForUser(app.db, owner?.id ?? ""))?.welcomeSentAt === null;
    };

    await auth.api.signUpEmail({ body: { name: "Someone", email, password: "typed-by-someone-at-sign-up" } });
    await run(buildShopSql({ ...INPUT, email, now: 4 }));
    expect(await signIn("typed-by-someone-at-sign-up")).toBe(401);
    expect(await welcomeDue()).toBe(true);

    // The shop has since chosen its own: a rerun leaves it, and sends no second welcome.
    const owner = await app.db.select().from(user).where(eq(user.email, email)).get();
    await app.db.insert(account).values({
      id: crypto.randomUUID(),
      accountId: owner?.id ?? "",
      providerId: "credential",
      userId: owner?.id ?? "",
      password: await hashPassword("chosen-by-the-shop-itself"),
    });
    await app.db
      .update(shop)
      .set({ welcomeSentAt: new Date() })
      .where(eq(shop.userId, owner?.id ?? ""));
    await run(buildShopSql({ ...INPUT, email, now: 5 }));
    expect(await signIn("chosen-by-the-shop-itself")).toBe(200);
    expect(await welcomeDue()).toBe(false);
  });

  it("sends a signed-in shop from the dashboard to its drawings", async () => {
    const signedIn = await createSignedInUser("dash@corner.test");
    const { app, context } = createAppContext();
    await app.db.insert(shop).values({ ...INPUT, userId: signedIn.id, contactEmail: "dash@corner.test" });
    const thrown = await thrownBy(() => dashboard.loader(routeArgs(get("/dashboard", signedIn.cookie), context)));
    expect((thrown as Response).headers.get("Location")).toBe("/shop");
  });
});
