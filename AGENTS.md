# AGENTS.md

Instructions for agents working on Counterlot. Every coding tool reads this file: Codex directly, Claude Code through
`CLAUDE.md`. Read this file, then `DESIGN.md` before any UI work. Counterlot belongs to Zach: "Zach" below means him.

## What this is

**Counterlot** (`counterlot`) runs free, checkable release drawings for independent card shops: customers enter
free, winners are drawn by a published, seed-committed shuffle, and they pick up and pay at the shop's counter. It is
live on the preview environment at https://counterlot.autoshed.app, with invited shops only.

A small full-stack web app on Cloudflare Workers: server-rendered React pages, email + password accounts for shops,
a D1 (SQLite) database, Resend for email and Cron Triggers for the draw and the deletions. It started as a copy of
`gebs2180/app-template` (Stripe Checkout is still there, switched off). The copy doesn't follow the template: a fix
made there has to be ported here by hand. Plans and decisions live in `gebs2180/autonomy`.

## Drawings phase (MVP)

Invited card shops run free release drawings; entrants enter, get drawn and pick up at the counter. Production, ads
and outreach wait for Zach.

- Shops: invite only (`PUBLIC_SIGNUP` stays `"false"`). Zach runs `npm run shop:create -- --env preview` (or
  `--env production`, `--local`): it makes a confirmed user with no password and the shop profile
  (`scripts/create-shop.ts`, SQL in `scripts/lib/shop-sql.ts`). Within 5 minutes the cron emails the shop a welcome
  with a "Set your password" link (a Better Auth reset token valid 7 days); a rerun sends a fresh one while the shop
  has no password. The shop then accepts the shop terms (`TERMS_VERSION`) before its first drawing. Shop pages are under `/shop`;
  every loader and action calls `requireShop`, actions also `requireSameOrigin`, and `getOwnDrawing` scopes to the
  shop's own drawings.
- Drawings: `app/lib/drawings.server.ts` (save, draw, pickup emails, release, counter, CSV). Rules lock once the
  drawing opens; the official rules text is versioned per drawing (`rulesVersion`, `app/lib/rules.ts`). Each drawing
  has a printable counter sign at `/shop/drawings/<id>/sign` with a QR code drawn in-app (`app/lib/qr.ts`, `uqr`). NY, FL and RI are always excluded (`ALWAYS_EXCLUDED` in `app/lib/states.ts`); minimum age 18.
- Entry: `/d/<slug>` through `app/lib/entries.server.ts` (honeypot, age gate, state, rate limits, Turnstile, one row
  per inbox, emailed confirmation by POST). One inbox: `normalizeEmail` (`app/lib/email-identity.ts`) lowercases,
  drops `+tags`, and for Gmail drops dots and folds googlemail.com; the key is unique per drawing. So it is one entry
  per confirmed email address, not per person: the shop's page and CSV flag entries that share a name
  (`normalizeName`), and the rules void a second entry by one person. The date of birth is never stored; under 13,
  nothing is. An age refusal sets a per-drawing, HttpOnly cookie (`age_refused_<slug>`, `AGE_REFUSAL_HOURS`, no date
  of birth in it) that refuses that browser's next tries with the same words.
- No payment, deposit, purchase or bonus entry: the `entry` table has no column for one, and
  `test/workers/drawing-rules.test.ts` pins its columns and bans the words "raffle" and "lottery" in code and copy.
- The draw: `app/lib/draw.ts`. The SHA-256 of the seed is public from creation; the seed is revealed at the draw,
  and `/d/<slug>/results` lets anyone rerun it. `runDraw` stores each counted entry's place (`entry.drawPosition`)
  in the same D1 batch that claims the drawing, and the results page, the CSV, releases and outcome emails read that
  stored order, never a recomputed one: the public check compares the rerun shuffle with it, so it can fail. The
  claim fails if the count of confirmed entries changed while the draw ran, `confirmEntry` writes only while the
  drawing is undrawn and before its close (in the same SQL statement), and nothing draws until `DRAW_GRACE_MS` (1
  minute) after the close. The published method (`DRAW_METHOD`) and the code must match:
  `test/workers/draw.test.ts` pins an order from a separate implementation.
- Pickup codes are derived from `PICKUP_CODE_SECRET` (HMAC), set per environment by Zach. Drawings drawn before
  that secret existed (`drawing.pickupCodeVersion` 1) keep deriving from `BETTER_AUTH_SECRET`
  (`pickupSecretFor`), so their codes stay valid. Rotating either secret voids the codes it made: not during a
  pickup window.
- Releases: a shop can release an unclaimed win to the next alternate until `RELEASE_DAYS_AFTER_PICKUP` (7) days
  after pickup ends (`releaseWin`), so every deadline is over before the deletion 30 days after pickup ends.
- Cron Triggers (`workers/scheduled.ts` → `app/lib/jobs.server.ts`): every 5 minutes, draw each drawing whose
  entries closed at least a minute ago (same `runDraw` as the button, whose claim lets only one draw through) and email the shop, email
  entrants who weren't drawn their place on the backup list, and send due shop welcomes (the draw and the outcome
  emails only for drawings under rules version `AUTOMATIC_RULES_VERSION` (2) or later, which promise them); daily at 08:00 UTC, delete entrants' email, name and state `RETENTION_DAYS` (30) after a
  drawing's pickup ends (`app/lib/retention.server.ts`), then email `ADMIN_EMAILS` a summary. A failed draw or
  email step is emailed to `ADMIN_EMAILS` as it happens, at most hourly per step and drawing
  (`app/lib/alerts.server.ts`, recorded in `ops_failure`: no entrant data). Locally, trigger one with
  `http://localhost:5173/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*`.
- Still here from the landing page: the waitlist (now "Request access") through `app/lib/waitlist.server.ts`, page
  views by UTC day and `utm_source` in `workers/handler.ts`, and `/admin` with `/admin/waitlist.csv` for
  `ADMIN_EMAILS` (account from `npm run admin:create`; sign-up makes none for such an address, and answers as it does
  for a taken one). Sources (`app/lib/traffic.ts`): `ads`, the tracked-link channels `direct-note`, `host`, `group`,
  `intro` and `social`, then `none` and `other`; the column is plain text, so adding a source needs no migration.
  The "who runs this" line under the form (`app/components/who-runs-this.tsx`) stays.
- Switched off, not deleted: `PUBLIC_SIGNUP` and `CHECKOUT_ENABLED` in `wrangler.jsonc`. Tests run with both on
  (`vitest.config.ts`).
- The privacy note on the home page and the official rules (`app/lib/rules.ts`) promise what the code stores and
  does. Change them together. Say "drawing" or "release draw", never "raffle" or "lottery".

## Stack

| Layer    | Choice                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------- |
| Runtime  | Cloudflare Workers (`nodejs_compat`), Wrangler 4, Node 24 locally and in CI (`.nvmrc`)            |
| Web      | React Router 8 framework mode (SSR), React 19, Vite 8 with `@cloudflare/vite-plugin`, TS strict   |
| UI       | Tailwind CSS 4, shadcn/ui (`radix-vega` style, lucide icons), Atkinson Hyperlegible Next font     |
| Data     | D1 through Drizzle ORM; migrations by drizzle-kit, applied by `wrangler d1 migrations apply`      |
| Auth     | Better Auth: email + password, email verification, password reset; sessions and rate limits in D1 |
| Payments | Stripe Checkout (test mode), webhook at `/api/stripe/webhook`                                     |
| Email    | Resend HTTP API; logged to the terminal locally when `RESEND_API_KEY` is empty                    |
| Tests    | Vitest 5: `workers` project in workerd (`@cloudflare/vitest-plugin`), `node` project for scripts  |

React Router: this is v8 (what Cloudflare's template installs today); v7 docs mostly apply. Read
`.agents/skills/react-router/SKILL.md` and the installed docs in `node_modules/react-router/docs/` before
changing routing, loaders, actions or middleware.

## Commands

On Windows use `npm.cmd` (and `npx.cmd`) from PowerShell.

| Command                                  | What it does                                                                      |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| `npm install`                            | Install (exact versions; also generates `worker-configuration.d.ts`)              |
| `npm run setup`                          | Once per clone: create `.dev.vars` with a generated auth secret, migrate local D1 |
| `npm run dev`                            | Dev server on http://localhost:5173 (port is fixed: it is `APP_URL`)              |
| `npm run db:seed`                        | Local demo account (prints its password) and sample notes                         |
| `npm run admin:create -- --env preview`  | Zach: create or reset the owner account (also `--env production`, `--local`)      |
| `npm run shop:create -- --env preview`   | Zach: invite a shop or update its profile (also `--env production`, `--local`)    |
| `npm run typecheck`                      | Generate types (Wrangler + React Router), then `tsc -b`                           |
| `npm run lint` / `npm run format`        | ESLint (type-aware) + Prettier check / Prettier write                             |
| `npm test`                               | All tests (`npx vitest run --project workers` or `--project node` for one)        |
| `npm run build`                          | Production build into `build/`                                                    |
| `npm run preview`                        | Build, then serve the build locally on 5173                                       |
| `npm run smoke -- <url>`                 | Read-only checks against a running app (CI runs it against the preview)           |
| `npm run db:generate -- --name <change>` | New migration from `app/db/schema.ts`                                             |
| `npm run db:migrate:local`               | Apply migrations to the local D1                                                  |
| `npm run typegen`                        | Regenerate `Env` types and route types after editing `wrangler.jsonc` or routes   |

Zach runs anything that changes a server: `db:migrate:preview`, `db:migrate:production`, `deploy:preview`,
`deploy:production`, `wrangler d1 create`, `wrangler secret put`. Sessions run read-only checks only.

Before every commit: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` must pass.

## Layout

```
app/
  root.tsx                 Layout, header, skip link, error boundary
  routes.ts                Route table (add every new route here)
  routes/                  Pages and resource routes (api.*, healthz)
  components/ui/           shadcn/ui components (generated, then themed by tokens)
  components/              App components (AuthLayout, FormAlert, TextLink)
  db/schema.ts             Drizzle schema (app tables); db/auth-schema.ts is generated by Better Auth
  lib/*.server.ts          Server-only code: config, auth, payments, email, logging, security headers
  lib/                     Shared code: site name, products, redirects, auth client
  entry.server.tsx         SSR with a per-request CSP nonce
  app.css                  Design tokens (must match DESIGN.md)
workers/app.ts             Worker entry (Sentry only with a DSN); workers/handler.ts does config checks, context,
                           headers, logging; workers/scheduled.ts runs the Cron Triggers (app/lib/jobs.server.ts)
migrations/                SQL migrations (generated; review before applying)
scripts/                   setup-local, seed, smoke, check-deploy, create-shop, create-admin (Node, type stripping)
test/workers/              Tests that run in workerd with a real local D1
test/node/                 Tests for scripts and repository checks (design tokens)
```

Request flow: `workers/app.ts` → `createFetchHandler` (validates config, builds the app context, adds security
headers and session cookies, logs one line) → React Router → loaders and actions read
`getApp(context)` for `{ env, config, db, ctx, requestId }`.

## How to add a database table

1. Add the table to `app/db/schema.ts` (use the `timestamps` helper; reference `user.id` with `onDelete: "cascade"`
   when rows belong to a user).
2. `npm run db:generate -- --name add_<table>`, then read the generated SQL in `migrations/`.
3. `npm run db:migrate:local`, and use it in loaders and actions through `getApp(context).db`.
4. Scope every query and write to the signed-in user (`where(eq(table.userId, user.id))`): ids from the client
   are untrusted.
5. Add tests in `test/workers/` (each test file gets a fresh, migrated database).

Keep SQL portable: use Drizzle's query builder and avoid D1-only SQL where a portable form exists, so an app can
move to Postgres (through Hyperdrive) when it outgrows D1. D1 has no interactive transactions: use
`db.batch([...])` for writes that must commit together.

## How to add a page or route

1. Create `app/routes/<name>.tsx` and add it to `app/routes.ts`, then `npm run typegen`.
2. Export `meta` with a title like `` `Page · ${site.name}` ``, a `loader` and, for forms, an `action`.
3. If it needs a signed-in user, call `requireUser(request, context)` at the top of the loader AND the action.
   A parent route's check does not protect a child: React Router runs loaders in parallel and clients can call any
   route's loader or action directly.
4. Add the route to `test/workers/auth-guards.test.ts`: to `PROTECTED_PATHS` (the test then proves anonymous
   visitors are turned away) or, with a reason, to `PUBLIC_ROUTES`. The test fails until you do.
5. Build the UI from `app/components/ui` and follow `DESIGN.md`: one `h1`, labels on every field, `autoComplete`
   on personal data, errors in a `FormAlert`, everything usable by keyboard with a visible focus ring.
6. Validate form input with zod in the action; return `data({ error }, { status: 400 })` on bad input.
7. Redirect only to paths that passed `safeRedirectPath` (`app/lib/redirects.ts`).

Resource routes (JSON endpoints) return `Response.json(...)` with `Cache-Control: no-store` when the data is
private. A shadcn component you need: `npx shadcn add <name>` (uses the pinned CLI), then check that its focus ring
uses `ring-ring` (not `ring-ring/50`) so it stays visible.

## Auth

- Config: `app/lib/auth-config.server.ts`. Email verification is required before sign-in; passwords are 15 to 128
  characters (`MIN_PASSWORD_LENGTH`, following NIST SP 800-63B rev. 4 for a password that is the only factor);
  sign-in, sign-up and email endpoints are rate limited (counters in D1).
- Auth forms call Better Auth from the browser (`app/lib/auth-client.ts`) so its origin checks and rate limits
  apply. Server-side `auth.api.*` calls skip both: don't use them for user-facing sign-in or sign-up.
- After changing Better Auth options or plugins, regenerate its tables:
  `npx auth@1.7.29 generate --config scripts/auth-schema.config.ts --output app/db/auth-schema.ts --yes`, then
  `npm run db:generate`.
- The emailed confirmation link works in one step only in the browser that signed up (a signed cookie,
  `app/lib/email-confirmation.server.ts`). Opened anywhere else, it leads to `/reset-password?confirm=1`: the person
  chooses a password, which replaces the one typed at sign-up and confirms the address. Any completed password reset
  confirms the address too. Keep it so: a password typed before the address was confirmed proves nothing.
- Locally, verification and reset links are printed in the dev server's terminal.

## Payments

- Products live in `app/lib/products.ts` (prices in cents). Checkout: `createCheckoutSession` in
  `app/lib/payments.server.ts`; the success page only reads the purchase, the webhook marks it paid.
- Every product needs a Stripe product tax code (`taxCode`, from https://docs.stripe.com/tax/tax-codes), sent as
  `product_data.tax_code`. With Managed Payments or Stripe Tax on, Checkout fails without one ("product tax code
  is missing"); with one, checkouts work whether or not they are on. Use `TAX_CODES.saasPersonal`
  (`txcd_10103000`, the example's) or `TAX_CODES.saasBusiness` (`txcd_10103001`, software bought for work), or
  another code that fits what the app sells. A product without one fails typecheck.
- Managed Payments (Stripe as merchant of record) is set explicitly on every Checkout Session
  (`managed_payments[enabled]`), on by default; a product sets `managedPayments: false` to opt out. Only digital,
  fully automated products qualify. With it on, Checkout refuses `automatic_tax`, `tax_id_collection`,
  `payment_method_types`, shipping and statement-descriptor options: don't add them.
- Checkout Sessions carry `metadata.appUrl`; the webhook ignores sessions whose `appUrl` isn't this app's
  `APP_URL`, because every app and environment on the Stripe account receives every event.
- The webhook verifies the signature on the raw body (`constructEventAsync`), records the event id in
  `stripe_event` in the same D1 batch as its effects, and ignores redeliveries. Effects are idempotent upserts that
  never downgrade a paid purchase. Put emails or API calls triggered by an event on a Queue keyed on the event id.
- Refunds revoke: a full refund (`charge.refunded`) moves the purchase to `refunded`, a lost dispute
  (`charge.dispute.closed`) to `charged_back`; both are final. They find the purchase by PaymentIntent and are
  recorded in `payment_revocation` first, so one that arrives before `checkout.session.completed` still applies.
  Partial refunds keep access. Gate what a purchase unlocks on `hasPaidPurchase` (status `paid` only).
- Local webhooks: Zach runs
  `stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded,charge.dispute.closed --forward-to localhost:5173/api/stripe/webhook`
  and pastes the printed `whsec_...` into `.dev.vars` as `STRIPE_WEBHOOK_SECRET`, with a test key
  (`sk_test_`/`rk_test_`) as `STRIPE_SECRET_KEY`. The Stripe CLI requires `--events`: the list is `WEBHOOK_EVENTS`
  in `app/lib/stripe-events.ts`, and `test/node/stripe-events.test.ts` keeps the docs in step
  with it. Test card: 4242 4242 4242 4242, any future date, any CVC.

## Configuration and secrets

- `wrangler.jsonc` has three environments: the top level is **local only**, plus `env.preview` and
  `env.production`. Bindings, `vars` and `secrets` are not inherited: repeat them in every environment. The build
  picks the environment from `CLOUDFLARE_ENV` (see the `deploy:*` scripts).
- `secrets.required` must list every secret the app reads: Wrangler loads only the listed names from `.dev.vars`.
  Add a new secret there (all three environments), to `.dev.vars.example` (name only), and to `parseConfig`. The two
  exceptions, optional secrets that must not block a deploy, are below.
- `app/lib/config.server.ts` validates the configuration on every request. A bad configuration makes the Worker
  answer 500 and log `config.invalid` with the setting's name (never its value).
- R2 (`FILES`) and Queues (`JOBS`) are stubbed, commented out, in `wrangler.jsonc`. Uncomment, create the resource
  (Zach), then `npm run typegen`.
- Two optional secrets are not in `secrets.required`, on purpose (Wrangler refuses to deploy while a required secret is
  unset): `SENTRY_DSN` (error reporting, off without it) and `MAINTENANCE_BANNER` (a notice on every page, set and
  removed with `wrangler secret put` / `delete`, no code deploy). Their types are in `app/env.d.ts`. Vars
  `SUPPORT_EMAIL` (Reply-To on every email, and the footer's Help address) and `EMAIL_DAILY_ALERT_AT` are in every
  environment. See [docs/ops/monitoring.md](docs/ops/monitoring.md).

## Security and operations

- CSP: `app/lib/security-headers.server.ts`. Documents get a per-request nonce; scripts never get `'unsafe-inline'`
  or `'unsafe-eval'`. A new third-party origin goes into the one matching directive there. Static files get their
  headers from `public/_headers`.
- `/healthz` checks D1 and that every file in `migrations/` is applied (503 naming the missing ones), and reports
  the git commit the Worker was built from. Logs are JSON objects via `log.info("event.name", { fields })` (`app/lib/log.server.ts`);
  never log secrets, tokens, cookies or URLs with query strings.
- Errors go through `reportError` (`app/lib/observability.server.ts`), which logs 4xx route responses as
  `http.not_found` (info) or `http.client_error` (warn) and everything else as `error.unhandled`, sends those to
  Sentry when `SENTRY_DSN` is set (`app/lib/sentry.server.ts`: no headers, cookies, bodies or user fields, and every
  string scrubbed of addresses and tokens), and emails an alert to `ADMIN_EMAILS` at most hourly per route.
- Alerts (`app/lib/alerts.server.ts`, recorded in `ops_failure`): failed cron steps, server errors on requests and
  failed email sends, at most 10 request and email alerts an hour in all (the cron's steps are outside that cap); a daily email counter (`email_send_count`) that warns at
  `EMAIL_DAILY_ALERT_AT`; the daily summary. Send all mail through `getMailer` (`app/lib/mailer.server.ts`) so it is
  counted, batches per message. A Worker that can't start, or Resend being down, shows in Sentry and the outside
  health check, not in these.
- CI's lint job runs `node scripts/check-migrations.ts`: a migration that drops, renames, or adds a `NOT NULL` column
  without a default fails unless it carries a `-- migration-guard: <why it is safe>` line, because a rollback keeps
  the newer schema.

## Tests

- Workers tests use fake keys defined in `vitest.config.ts`, never real ones, and stub outbound `fetch` (Stripe,
  Resend). Helpers in `test/workers/helpers.ts`: `createSignedInUser`, `createAppContext`, `routeArgs`, `post`.
- Storage is isolated per test file, not per test: use unique emails and ids within a file.
- Write fake Stripe-looking values from parts (`["sk", "test", "x"].join("_")`) so secret scanners stay quiet.

## Rules

- **Secrets**: never read, print or commit `.dev.vars`, `.env` or any real key. Zach pastes every real secret
  himself (`.dev.vars`, `wrangler secret put`). The repo is public: commit nothing secret, not even test keys.
- **Live keys**: never add a live Stripe key (`sk_live_`/`rk_live_`) or set `STRIPE_ALLOW_LIVE_KEYS` to `"true"`.
  Only Zach does that, in production, at launch. The app refuses live keys otherwise.
- **Trademarks**: no Pokémon names, logos or card art (or any other company's) in code, copy, images or test data
  without Zach's written legal OK.
- **Accounts and servers**: make no changes to Zach's Cloudflare, Stripe, Resend or GitHub settings. Personal
  accounts only, nothing from an employer.
- **Deny rules**: `.claude/settings.json` stops Claude Code from reading `.env*` and `.dev.vars*` (not the `.example`
  files) and from running commands that deploy, roll back, change secrets, write to or export remote D1, write to R2
  or KV (local too) or Queues, migrate or create accounts on preview or production, change the Stripe account, or
  discard work, force-push or change GitHub settings; each rule is written for Bash and for PowerShell. They match
  command text only: `sh -c`, scripts, `npx --yes wrangler`, `npm exec`, `git -C`, full binary paths, `Get-Content`
  and other tools get past them, so the rules above still apply. Rules load when a session starts. Changing the file
  is Zach's edit (sessions are denied it). `/code-review` follows `REVIEW.md`. (Zach, 2026-12-17)
- **Git**: never push to `main`. Branch, open a PR with `--body-file`, turn on auto-merge
  (`gh pr merge <n> --merge --auto`). Run `/code-review` on the diff before committing: high for auth, money and
  security changes.
- **Dependencies**: exact versions only (`.npmrc` has `save-exact`). A new package with an install script needs an
  entry in `allowScripts` in `package.json`; add one only when the script is needed.
- **Line endings**: LF (`.gitattributes`). On Windows, write files with an editor or tool that keeps LF.

## Known pitfalls

- Port 5173 must be free: `APP_URL` and Better Auth's trusted origin are `http://localhost:5173`.
- First load after installing may show "504 Outdated Optimize Dep" in dev: reload.
- `npm run typegen` after changing `wrangler.jsonc` or adding a route, or types go stale.
- The top-level Wrangler environment refuses to serve on a non-localhost hostname. Never deploy it: always deploy
  with `npm run deploy:preview` or `npm run deploy:production`.
- The deploy scripts refuse anything but a clean `main` that matches `origin/main` (`scripts/check-deploy.ts`): a
  deploy from a stale checkout once left a merged fix off the template's preview. Check `/healthz`'s `commit` after
  a deploy.
- `wrangler d1 migrations apply` for preview or production changes a server: Zach runs it, before the deploy.
- Stripe's package prints sourcemap warnings under Vite; `vitest.config.ts` filters them.

## Production

Not set up yet. It follows [docs/deploy.md](docs/deploy.md) with `--env production` and the `:production` scripts,
after setting its database id, `APP_URL` and `EMAIL_FROM` in `wrangler.jsonc` (and `routes` for its host). Live
Stripe keys and `STRIPE_ALLOW_LIVE_KEYS: "true"` come last, from Zach, if Counterlot ever takes payments.

## Decisions

- Stack: React Router on Workers, React + shadcn/ui + Tailwind, D1 through Drizzle, Better Auth, R2/Queues/Cron,
  Stripe test mode; apps outgrowing D1 move to Postgres through Hyperdrive. Rejected: Next.js via OpenNext,
  Vercel, a Spring Boot service per app. (Zach, 2026-12-04)
- No Pokémon names, logos or card art without Zach's legal OK. (Zach, 2026-12-04)
- React Router v8, the successor to v7, as `create-cloudflare` installs it. (Zach, 2026-12-04)
- Auth guards in every protected loader AND action (`requireUser`), enforced by `test/workers/auth-guards.test.ts`.
  (Zach, 2026-12-04)
- Auth forms call Better Auth from the browser, so its origin checks and rate limits apply. (Zach, 2026-12-04)
- Rate limit counters live in D1, because Workers isolates share no memory. (Zach, 2026-12-04)
- Minimum password length 15 (maximum 128), following NIST SP 800-63B rev. 4 for passwords used as the only
  factor. (Zach, 2026-12-04)
- Configuration validated on every request (`config.invalid`, 500), and the live-key double gate: live Stripe keys
  are refused unless `STRIPE_ALLOW_LIVE_KEYS` is `"true"`. (Zach, 2026-12-04)
- Stripe webhook idempotency through `stripe_event` (recorded in the same D1 batch as the effects), upserts that
  never downgrade a paid purchase, and `metadata.appUrl` to ignore other apps' and environments' sessions.
  (Zach, 2026-12-04)
- Stripe Managed Payments for every digital app that takes real payments, set explicitly on each Checkout Session,
  on by default, with tax code `txcd_10103000` (personal) or `txcd_10103001` (business); a full refund or a lost
  dispute revokes the purchase. (Zach, 2026-12-05)
- shadcn/ui `radix-vega` style, Atkinson Hyperlegible Next, and dark mode that follows the system setting.
  (Zach, 2026-12-04)
- Tests in workerd through `@cloudflare/vitest-plugin`; exact version pins, with install scripts allowed only
  through `allowScripts`; Dependabot with a 3-day cooldown. (Zach, 2026-12-04)
  Its minor and patch PRs auto-merge once every required check passes (`.github/workflows/dependabot-automerge.yml`); majors wait
  for a person. (Zach, 2026-12-20)
- `secrets.required` lists every secret in all three Wrangler environments. (Zach, 2026-12-04) Except `SENTRY_DSN` and
  `MAINTENANCE_BANNER`, which are optional and must not block a deploy. (Session, 2026-12-15)
- Ops kit from the 2026-12-14 operations review, carried from the template: Sentry through `@sentry/cloudflare` behind
  `SENTRY_DSN`, with all data collection off and events scrubbed; `Reply-To: SUPPORT_EMAIL`; the maintenance banner as
  a secret; request and email alerts and the email counter on the existing alerts; the CI migration guard. Which
  Sentry account and the support promise are Zach's (queue G2, G3). (Session, 2026-12-15)
- Drawings MVP scope: invite-only shops, free entry only (no payment, deposit, purchase or bonus entries, ever), NY,
  FL and RI always excluded, minimum age 18 with nothing stored under 13, a committed-seed verifiable draw, pickup
  codes, and entrant data deleted 30 days after pickup ends. (Zach, 2026-12-06)
- Held majors: TypeScript 7 until typescript-eslint supports it, ESLint 10 until eslint-plugin-jsx-a11y does, and
  `@types/node` follows the Node runtime major (24). (Zach, 2026-12-04)
- Claude Code deny rules in `.claude/settings.json` for anything that can't be undone, and a `REVIEW.md` for
  `/code-review`, from Anthropic's post "Rethinking Claude Code best practices" (2026-12-16). (Zach, 2026-12-17) Beyond
  the autonomy repo's set, the rules also deny `wrangler d1 export --remote` (it copies customers' data to disk) and
  `stripe trigger` (its events reach every app on the Stripe account). (Session, 2026-12-17)
