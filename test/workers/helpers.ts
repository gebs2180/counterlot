import { hashPassword } from "better-auth/crypto";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { RouterContextProvider } from "react-router";

import { createDb } from "~/db/client.server";
import { account, shop, user } from "~/db/schema";
import { appContext, type AppContext } from "~/lib/app-context.server";
import { getAuth } from "~/lib/auth.server";
import { loadConfig } from "~/lib/config.server";
import { TERMS_VERSION } from "~/lib/drawings";
import type { EmailMessage, Mailer } from "~/lib/email.server";

/** Matches APP_URL in wrangler.jsonc, so Better Auth's origin checks pass. */
export const APP_URL = "http://localhost:5173";

/** The test env (see vitest.config.ts) with some values replaced. */
export function testEnv(overrides: Partial<Record<keyof Env, unknown>> = {}): Env {
  return { ...env, ...overrides } as Env;
}

/** The context workers/handler.ts builds for a request, for calling loaders and actions directly. */
export function createAppContext(appEnv: Env = env): { context: RouterContextProvider; app: AppContext } {
  const app: AppContext = {
    env: appEnv,
    ctx: createExecutionContext(),
    config: loadConfig(appEnv),
    db: createDb(appEnv.DB),
    requestId: "test-request",
    responseHeaders: new Headers(),
  };
  const context = new RouterContextProvider();
  context.set(appContext, app);
  return { context, app };
}

/** Loader/action arguments for a request. */
export function routeArgs<P extends Record<string, string> = Record<string, never>>(
  request: Request,
  context: RouterContextProvider,
  params: P = {} as P,
) {
  return { request, context, params, url: new URL(request.url), pattern: new URL(request.url).pathname };
}

export function get(path: string, cookie?: string): Request {
  return new Request(new URL(path, APP_URL), { headers: cookie ? { Cookie: cookie } : {} });
}

export function post(path: string, fields: Record<string, string>, cookie?: string): Request {
  return new Request(new URL(path, APP_URL), {
    method: "POST",
    body: new URLSearchParams(fields),
    headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: APP_URL },
  });
}

/** Runs a loader or action and returns what it threw (React Router redirects are thrown Responses). */
export async function thrownBy(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to throw");
}

/** Creates a user with a confirmed email address and signs them in. Returns the id and a Cookie header value. */
export async function createSignedInUser(email: string, name = "Test User"): Promise<{ id: string; cookie: string }> {
  const { app } = createAppContext();
  const auth = getAuth(app);
  const password = `test-password-${crypto.randomUUID()}`;
  // Straight into the database, as scripts/create-admin.ts does: sign-up refuses the addresses in ADMIN_EMAILS.
  const id = crypto.randomUUID();
  await app.db.insert(user).values({ id, name, email, emailVerified: true });
  await app.db.insert(account).values({
    id: crypto.randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(password),
  });
  const response = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  if (!response.ok) throw new Error(`Sign-in failed with status ${response.status}`);
  const cookie = response.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");
  return { id, cookie };
}

/** A signed-in shop account with a profile (as `npm run shop:create` makes), terms accepted unless told otherwise. */
export async function createShopAccount(
  email: string,
  options: { name?: string; acceptedTerms?: boolean } = {},
): Promise<{ id: string; userId: string; cookie: string }> {
  const signedIn = await createSignedInUser(email, options.name ?? "Shop Owner");
  const { app } = createAppContext();
  const [row] = await app.db
    .insert(shop)
    .values({
      userId: signedIn.id,
      name: options.name ?? "Corner Cards",
      city: "Columbus",
      state: "OH",
      pickupAddress: "1 Main St",
      contactEmail: email,
      timeZone: "America/New_York",
      // Already signed in with a password, so its welcome isn't due.
      welcomeSentAt: new Date(),
      ...(options.acceptedTerms === false ? {} : { termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION }),
    })
    .returning({ id: shop.id });
  if (!row) throw new Error("Shop was not created");
  return { id: row.id, userId: signedIn.id, cookie: signedIn.cookie };
}

/** A mailer that keeps what it was asked to send. */
export function recordingMailer(options: { fail?: boolean } = {}): {
  mailer: Mailer;
  sent: Omit<EmailMessage, "idempotencyKey">[];
} {
  const sent: Omit<EmailMessage, "idempotencyKey">[] = [];
  const mailer: Mailer = {
    send(message) {
      if (options.fail) return Promise.reject(new Error("mail is down"));
      sent.push(message);
      return Promise.resolve();
    },
    sendBatch(messages) {
      if (options.fail) return Promise.reject(new Error("mail is down"));
      sent.push(...messages);
      return Promise.resolve();
    },
  };
  return { mailer, sent };
}
