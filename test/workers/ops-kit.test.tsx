/** The ops kit: support address, maintenance banner, request and email alerts, the hourly cap and the email counter. */
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MaintenanceBanner, SupportLink } from "~/components/site-notices";
import { createDb } from "~/db/client.server";
import { emailSendCount, opsFailure } from "~/db/schema";
import {
  ALERT_EVERY_MS,
  type AlertContext,
  dailySummary,
  dailySummaryEmail,
  MAX_ALERTS_PER_HOUR,
  recordEmailSent,
  reportJobFailure,
  withEmailMonitoring,
} from "~/lib/alerts.server";
import { parseConfig } from "~/lib/config.server";
import { createResendMailer, EmailSendError, type EmailMessage, type Mailer } from "~/lib/email.server";
import { loader as rootLoader } from "~/root";

import { createFetchHandler } from "../../workers/handler";
import { APP_URL, createAppContext, get, routeArgs, testEnv } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function quietConsole() {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
}

function recorder(fail?: () => Error): Mailer & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    send(message) {
      if (fail) return Promise.reject(fail());
      sent.push(message);
      return Promise.resolve();
    },
    sendBatch(messages) {
      if (fail) return Promise.reject(fail());
      sent.push(...messages);
      return Promise.resolve();
    },
  };
}

const db = createDb(env.DB);

function alerts(mailer: Mailer, adminEmails = ["ops@example.test"]): AlertContext {
  return { db, mailer, config: { adminEmails, appEnv: "preview", appUrl: "https://counterlot.example.test" } };
}

/** Each test works on its own day, far from the others, so throttles and counters don't meet. */
function day(n: number): number {
  return Date.UTC(2031, 0, 1) + n * 24 * 60 * 60 * 1000 + 9 * 60 * 60 * 1000;
}

const base = {
  APP_ENV: "local",
  APP_URL: "http://localhost:5173",
  EMAIL_FROM: "a@b.test",
  BETTER_AUTH_SECRET: "x".repeat(32),
};

describe("configuration", () => {
  it("reads the support address, the banner and the threshold", () => {
    const config = parseConfig({ ...env, ...base, SUPPORT_EMAIL: "Support@Autoshed.app", EMAIL_DAILY_ALERT_AT: "50" });
    expect(config.supportEmail).toBe("support@autoshed.app");
    expect(config.emailDailyAlertAt).toBe(50);
    expect(config.maintenanceBanner).toBeUndefined();
    expect(() => parseConfig({ ...env, ...base, SUPPORT_EMAIL: "a@b.test, c@d.test" })).toThrow(/SUPPORT_EMAIL/);
    expect(() => parseConfig({ ...env, ...base, EMAIL_DAILY_ALERT_AT: "0" })).toThrow(/EMAIL_DAILY_ALERT_AT/);
    // A long banner is cut, never a config error that would take every page down.
    const long = parseConfig({ ...env, ...base, MAINTENANCE_BANNER: "x".repeat(400) }).maintenanceBanner ?? "";
    expect(long).toHaveLength(300);
  });
});

describe("maintenance banner and support address", () => {
  it("are in the root loader once set", async () => {
    const off = createAppContext();
    expect(await rootLoader(routeArgs(get("/"), off.context))).toMatchObject({ maintenanceBanner: null });
    const on = createAppContext(testEnv({ MAINTENANCE_BANNER: "Drawings pause until 9 PM." }));
    expect(await rootLoader(routeArgs(get("/"), on.context))).toMatchObject({
      maintenanceBanner: "Drawings pause until 9 PM.",
      supportEmail: "support@autoshed.app",
    });
  });

  it("render as a status message and a mailto link, and nothing when unset", () => {
    expect(renderToString(<MaintenanceBanner message={null} />)).toBe("");
    expect(renderToString(<SupportLink email={null} />)).toBe("");
    expect(renderToString(<MaintenanceBanner message="<b>Back</b> soon" />)).toContain("&lt;b&gt;Back");
    expect(renderToString(<SupportLink email="help@example.test" />)).toContain('href="mailto:help@example.test"');
  });
});

describe("Reply-To", () => {
  it("is set on single and batch sends when SUPPORT_EMAIL is", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ id: "email_1" })));
    const mailer = createResendMailer({
      apiKey: "re_replyToTestOnly",
      from: "Counterlot <noreply@example.test>",
      userAgent: "ua",
      replyTo: "support@example.test",
      fetch: fetchStub,
    });
    const message = { to: "u@example.test", subject: "s", text: "t", html: "h" };
    await mailer.send(message);
    await mailer.sendBatch([message, { ...message, to: "v@example.test" }]);
    expect(JSON.parse(fetchStub.mock.calls[0]?.[1]?.body as string)).toMatchObject({
      reply_to: ["support@example.test"],
    });
    const batch = JSON.parse(fetchStub.mock.calls[1]?.[1]?.body as string) as { reply_to?: string[] }[];
    expect(batch.map((item) => item.reply_to)).toEqual([["support@example.test"], ["support@example.test"]]);
  });
});

describe("request and email alerts", () => {
  it("raise one for a server error on a request, keyed by route", async () => {
    quietConsole();
    const handler = createFetchHandler(() => Promise.reject(new Error("boom")));
    const ctx = createExecutionContext();
    const response = await handler(new Request(`${APP_URL}/shop/drawings/0b6f3c9a-1234?x=1`), testEnv(), ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(500);
    const rows = await db.select().from(opsFailure).where(eq(opsFailure.step, "request"));
    expect(rows.map((row) => row.key)).toContain("GET /shop/drawings/:id");
  });

  it("email at most once an hour per route, and at most MAX_ALERTS_PER_HOUR an hour in all", async () => {
    quietConsole();
    const mailer = recorder();
    const app = alerts(mailer);
    const now = day(1);
    expect(await reportJobFailure(app, { step: "request", key: "GET /a", error: new TypeError("x") }, now)).toEqual({
      emailed: true,
    });
    expect(await reportJobFailure(app, { step: "request", key: "GET /a", error: 1 }, now + 1)).toEqual({
      emailed: false,
    });
    expect(mailer.sent[0]?.text).toContain("Where: GET /a");
    for (let i = 0; i < MAX_ALERTS_PER_HOUR + 5; i++) {
      await reportJobFailure(app, { step: "request", key: `GET /x${"a".repeat(i)}`, error: 1 }, now + 10 + i);
    }
    expect(mailer.sent).toHaveLength(MAX_ALERTS_PER_HOUR);
    // The cron's own steps are outside the cap: request noise never hides a failed draw.
    expect(await reportJobFailure(app, { step: "draw", drawingId: "d-cap", error: 1 }, now + 50)).toEqual({
      emailed: true,
    });
    expect(
      await reportJobFailure(app, { step: "request", key: "GET /a", error: 1 }, now + ALERT_EVERY_MS + 100),
    ).toEqual({ emailed: true });
  });

  it("send one alert when failures of one kind arrive together", async () => {
    quietConsole();
    const mailer = recorder();
    const app = alerts(mailer);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => reportJobFailure(app, { step: "cron", error: 1 }, day(2) + i)),
    );
    expect(results.filter((result) => result.emailed)).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
  });
});

describe("email counter", () => {
  it("counts each message of a batch, and warns once a day at the threshold", async () => {
    quietConsole();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(day(10));
    const inner = recorder();
    const mailer = withEmailMonitoring(alerts(inner), 3);
    const message = { to: "u@example.test", subject: "Your entry", text: "t", html: "h" };
    await mailer.send(message);
    await mailer.sendBatch([message, message, message]);
    await mailer.send(message);
    const warnings = inner.sent.filter((sent) => sent.subject.includes("Email warning"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.subject).toBe("[Counterlot preview] Email warning: 4 sent today");
    const [row] = await db.select().from(emailSendCount).where(eq(emailSendCount.day, "2031-01-11"));
    // Five entrant emails and the warning itself.
    expect(row).toMatchObject({ sent: 6, warned: true });
  });

  it("reports a failed send as an email failure, with no address, and still throws it", async () => {
    quietConsole();
    const admin = recorder();
    const failing = recorder(() => new EmailSendError("Resend responded 429: too many, jane@example.test", 429));
    const app = { ...alerts(admin), mailer: withEmailMonitoring(alerts(failing), 80) };
    await expect(
      app.mailer.sendBatch([{ to: "u@example.test", subject: "s", text: "t", html: "h" }]),
    ).rejects.toBeInstanceOf(EmailSendError);
    const rows = await db.select().from(opsFailure).where(eq(opsFailure.key, "HTTP 429"));
    expect(rows[0]).toMatchObject({ step: "email", errorClass: "EmailSendError (HTTP 429)" });
  });

  it("never fails a send when counting fails", async () => {
    quietConsole();
    const inner = recorder();
    const broken = { ...alerts(inner), db: createDb({} as D1Database) };
    await expect(
      withEmailMonitoring(broken, 80).send({ to: "u@example.test", subject: "s", text: "t", html: "h" }),
    ).resolves.toBeUndefined();
    expect(inner.sent).toHaveLength(1);
  });

  it("counts a failed send once in the summary headline, though its cron step is recorded too", () => {
    const summary = {
      drawn: [],
      failures: [
        { step: "email" as const, failures: 1 },
        { step: "shop_drawn_email" as const, failures: 1 },
        { step: "request" as const, failures: 2 },
      ],
      winnersWaitingForCode: 0,
      emailsSentToday: 0,
      emailsSentYesterday: 0,
    };
    const content = dailySummaryEmail(summary, "preview", "https://x.test");
    expect(content.subject).toBe("[Counterlot preview] Daily summary: 0 drawings drawn, 1 email failure");
    expect(content.text).toContain("Last 24 hours: 0 drawings drawn, 1 email failure, 3 other failures.");
  });

  it("shows in the daily summary", async () => {
    const now = day(20);
    await recordEmailSent(db, 7, now - 24 * 60 * 60 * 1000);
    await recordEmailSent(db, 2, now);
    const summary = await dailySummary(db, now);
    expect(summary).toMatchObject({ emailsSentYesterday: 7, emailsSentToday: 2 });
    expect(dailySummaryEmail(summary, "preview", "https://x.test").text).toContain(
      "Emails sent by this app: 7 yesterday, 2 so far today (UTC).",
    );
  });
});
