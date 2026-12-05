/** Page-view counting, and the parts of the app that are switched off while it is a landing page. */
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { pageView } from "~/db/schema";
import { getAuth } from "~/lib/auth.server";
import { parseConfig } from "~/lib/config.server";
import * as dashboard from "~/routes/dashboard";
import * as signUp from "~/routes/sign-up";

import { createFetchHandler } from "../../workers/handler";
import { APP_URL, createAppContext, createSignedInUser, get, post, routeArgs, testEnv, thrownBy } from "./helpers";

const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36";
const html = () => Promise.resolve(new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }));

async function visit(path: string, headers: Record<string, string> = {}, method = "GET") {
  const ctx = createExecutionContext();
  const request = new Request(new URL(path, APP_URL), { method, headers: { "User-Agent": BROWSER, ...headers } });
  await createFetchHandler(html)(request, testEnv(), ctx);
  await waitOnExecutionContext(ctx);
}

describe("page views", () => {
  it("counts people on the home page by day and source, and nothing else", async () => {
    await visit("/?utm_source=ads");
    await visit("/?utm_source=ads&gclid=abc");
    await visit("/?utm_source=direct-note");
    await visit("/");

    await visit("/sign-in");
    await visit("/", {}, "HEAD");
    await visit("/", {}, "POST");
    await visit("/", { "User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" });
    await visit("/", { "User-Agent": "smoke-test/1.0" });
    await visit("/", { "Sec-Purpose": "prefetch" });
    await visit("/", { Cookie: "__Secure-better-auth.session_token=x" });

    const rows = await createAppContext().app.db.select().from(pageView);
    const day = new Date().toISOString().slice(0, 10);
    expect(rows.sort((a, b) => a.utmSource.localeCompare(b.utmSource))).toEqual([
      { day, utmSource: "ads", views: 2 },
      { day, utmSource: "direct-note", views: 1 },
      { day, utmSource: "none", views: 1 },
    ]);
  });
});

describe("with sign-up and checkout switched off", () => {
  const off = () => testEnv({ PUBLIC_SIGNUP: "false", CHECKOUT_ENABLED: "false" });

  it("is the default", () => {
    const config = parseConfig({
      APP_ENV: "local",
      APP_URL,
      EMAIL_FROM: "App <onboarding@resend.dev>",
      BETTER_AUTH_SECRET: "a".repeat(32),
    });
    expect(config.features).toEqual({ publicSignup: false, checkout: false });
    expect(config.adminEmails).toEqual([]);
    expect(config.turnstile).toBeUndefined();
  });

  it("refuses sign-up at the page and at the API", async () => {
    const { context, app } = createAppContext(off());
    expect(await thrownBy(() => signUp.loader(routeArgs(get("/sign-up"), context)))).toMatchObject({
      init: { status: 404 },
    });
    const response = await getAuth(app).handler(
      new Request(`${APP_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: APP_URL },
        body: JSON.stringify({ name: "X", email: "x@example.test", password: "long-enough-password" }),
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("not enabled");
  });

  it("refuses checkout, even for a signed-in user", async () => {
    const user = await createSignedInUser("buyer@example.test");
    const { context } = createAppContext(off());
    const result = await dashboard.action(
      routeArgs(post("/dashboard", { intent: "checkout", productId: "example" }, user.cookie), context),
    );
    expect(result).toMatchObject({ init: { status: 404 } });
  });

  it("refuses half a Turnstile setup", () => {
    expect(() => parseConfig({ ...testEnv({ TURNSTILE_SITE_KEY: "only-the-site-key" }) })).toThrow(/set together/);
  });
});
