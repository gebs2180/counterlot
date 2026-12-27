# AGENTS.md

Instructions for agents working on Counterlot. Every coding tool reads this file: Codex directly, Claude Code through
`CLAUDE.md`. Counterlot belongs to Zach: "Zach" below means him.

This file holds the rules, limits and pitfalls. The steps, explanations and reference are in `docs/`: **read the
matching doc before that kind of work**. If a doc contradicts this file, this file wins: report it. A doc that only says
more is not a contradiction, and applies too.

| Before you                                                                                                         | Read                                                                                         |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| do any UI work                                                                                                     | [DESIGN.md](DESIGN.md)                                                                       |
| look for where something lives, or change the stack                                                                | [docs/architecture.md](docs/architecture.md)                                                 |
| touch shops, drawings, entries, the draw, pickup, the cron jobs or the waitlist                                    | [docs/drawings.md](docs/drawings.md)                                                         |
| add or change a table, page or route                                                                               | [docs/adding-tables-and-pages.md](docs/adding-tables-and-pages.md)                           |
| touch sign-in, sign-up, password reset, email confirmation or a shop's account                                     | [docs/auth.md](docs/auth.md)                                                                 |
| touch products, checkout, the webhook or refunds                                                                   | [docs/payments.md](docs/payments.md)                                                         |
| touch a setting, secret, binding, cron job, outside origin, email, log line, error report, alert, `/healthz` or CI | [docs/configuration-and-operations.md](docs/configuration-and-operations.md)                 |
| prepare a deploy or a tear-down                                                                                    | [docs/deploy.md](docs/deploy.md)                                                             |
| look into a live problem                                                                                           | [docs/ops/runbook.md](docs/ops/runbook.md), [docs/ops/monitoring.md](docs/ops/monitoring.md) |
| change something that looks like a choice, or record a new one                                                     | [docs/decisions.md](docs/decisions.md)                                                       |

## What this is

**Counterlot** (`counterlot`) runs free, checkable release drawings for independent card shops: customers enter free,
winners are drawn by a published, seed-committed shuffle, and they pick up and pay at the shop's counter. It is live on
the preview environment at https://counterlot.autoshed.app, with invited shops only.

A small full-stack web app on Cloudflare Workers: server-rendered React pages, email + password accounts for shops, a D1
(SQLite) database, Resend for email and Cron Triggers for the draw and the deletions. It started as a copy of
`gebs2180/app-template` (Stripe Checkout is still there, switched off). The copy doesn't follow the template: a fix made
there has to be ported here by hand. Plans and decisions live in `gebs2180/autonomy`.

Before changing routing, loaders, actions or middleware, read `.agents/skills/react-router/SKILL.md` and
`node_modules/react-router/docs/`: this is React Router 8, and v7 docs mostly apply.

## Drawings phase (MVP)

Invited card shops run free release drawings. Production, ads and outreach wait for Zach.

- Shops are invite only: `PUBLIC_SIGNUP` stays `"false"`, and Zach runs `shop:create`. Every `/shop` loader and action
  calls `requireShop`, actions also `requireSameOrigin`, and `getOwnDrawing` scopes to the shop's own drawings.
- Free entry only: no payment, deposit, purchase or bonus entry, ever; `test/workers/drawing-rules.test.ts` pins the
  `entry` table's columns. Say "drawing" or "release draw", never "raffle" or "lottery", in code and copy.
- NY, FL and RI are always excluded and the minimum age is 18. The date of birth is never stored; under 13, nothing is.
  One entry per confirmed email address (`normalizeEmail`), not per person: the shop sees entries that share a name
  flagged.
- Rules lock once a drawing opens, and the official rules text is versioned per drawing (`rulesVersion`). The automatic
  draw and outcome emails run only from `AUTOMATIC_RULES_VERSION` (2) on: earlier rules don't promise them.
- The seed's hash is public from creation and the seed is revealed at the draw. `runDraw` stores each entry's place in
  the batch that claims the drawing; the results page, CSV, releases and emails read that stored order, never a
  recomputed one. The claim fails if the count of confirmed entries changed, `confirmEntry` writes only while the
  drawing is undrawn and before its close (in the same SQL statement), and nothing draws until 1 minute after it.
  `DRAW_METHOD` (the published method) and the code must match.
- Rotating `PICKUP_CODE_SECRET` or `BETTER_AUTH_SECRET` voids the pickup codes it made: not during a pickup window.
- A win can be released until 7 days after pickup ends; entrants' email, name and state are deleted 30 days after it.
- The home page's privacy note and the official rules (`app/lib/rules.ts`) promise what the code stores and does: change
  them together. The "who runs this" line under the waitlist form stays. `PUBLIC_SIGNUP` and `CHECKOUT_ENABLED` are
  switched off, not deleted: keep their code.

## Commands

On Windows use `npm.cmd` (and `npx.cmd`) from PowerShell. The rest (seeding, the owner account, smoke test and more) are
in [docs/architecture.md](docs/architecture.md), "All commands".

| Command                                  | What it does                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| `npm install`                            | Install (exact versions; also generates `worker-configuration.d.ts`)                         |
| `npm run setup`                          | Once per clone: create `.dev.vars` with a generated auth secret, migrate local D1            |
| `npm run dev`                            | Dev server on http://localhost:5173 (port is fixed: it is `APP_URL`)                         |
| `npm run typecheck`                      | Generate types (Wrangler + React Router), then `tsc -b`                                      |
| `npm run lint` / `npm run format`        | ESLint (type-aware) + Prettier check / Prettier write                                        |
| `npm test`                               | All tests (`npx vitest run --project workers` or `--project node` for one)                   |
| `npm run build` / `npm run preview`      | Production build into `build/` / build, then serve it locally on 5173                        |
| `npm run db:generate -- --name <change>` | New migration from `app/db/schema.ts`; `npm run db:migrate:local` applies it to the local D1 |

Zach runs anything that changes a server: `db:migrate:preview` and `db:migrate:production` (before the deploy),
`deploy:preview`, `deploy:production`, `admin:create` and `shop:create` with `--env`, `wrangler d1 create`,
`wrangler secret put`. `wrangler d1 migrations apply` for either is the same thing. Sessions run read-only checks only.

Before every commit: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` must pass.

## How to add a database table

- Rows that belong to a user reference `user.id` with `onDelete: "cascade"`. Read the generated SQL in `migrations/`
  before applying it, and add tests in `test/workers/`.
- Scope every query and write to the signed-in user (`where(eq(table.userId, user.id))`): ids from the client are
  untrusted.
- Keep SQL portable (Drizzle's query builder, no D1-only SQL where a portable form exists). D1 has no interactive
  transactions: writes that must commit together go in one `db.batch([...])`.
- A migration that drops, renames, or adds a `NOT NULL` column without a default fails CI unless it carries a
  `-- migration-guard: <why it is safe>` line, because a rollback keeps the newer schema.

## How to add a page or route

- Every route goes into `app/routes.ts` and into `test/workers/auth-guards.test.ts`: `PROTECTED_PATHS`, or
  `PUBLIC_ROUTES` with a reason. Pages export `meta` with a title like `` `Page · ${site.name}` ``.
- A page for signed-in users calls `requireUser(request, context)` at the top of the loader AND the action: a parent
  route's check does not protect a child.
- Validate form input with zod in the action and return `data({ error }, { status: 400 })` on bad input. Redirect only
  to paths that passed `safeRedirectPath` (`app/lib/redirects.ts`).
- JSON endpoints return `Response.json(...)`, with `Cache-Control: no-store` when the data is private.
- Follow `DESIGN.md`, with `app/components/ui`: one `h1`, labels on every field, `autoComplete` on personal data, errors
  in a `FormAlert`, everything usable by keyboard with a visible focus ring (`ring-ring`, not `ring-ring/50`: check each
  component `npx shadcn add <name>` brings in). `app/app.css` and `DESIGN.md` change together.

## Auth

- Email verification is required before sign-in; passwords are 15 to 128 characters; sign-in, sign-up and email
  endpoints are rate limited, with counters in D1.
- Sign-up makes no account for an address in `ADMIN_EMAILS` (`npm run admin:create` does), and answers as it does for an
  address that already has one.
- Auth forms call Better Auth from the browser (`app/lib/auth-client.ts`). Server-side `auth.api.*` calls skip its
  origin checks and rate limits: don't use them for user-facing sign-in or sign-up.
- A confirmation link works in one step only in the browser that signed up; anywhere else the person must choose a new
  password. Keep it so: a password typed before the address was confirmed proves nothing.
- After changing Better Auth options or plugins, regenerate its tables:
  `npx auth@1.7.29 generate --config scripts/auth-schema.config.ts --output app/db/auth-schema.ts --yes`, then
  `npm run db:generate`.

## Payments

- Every product (`app/lib/products.ts`, prices in cents) has a Stripe `taxCode` that fits what it sells. Managed
  Payments is set explicitly on every Checkout Session, on by default; only digital, fully automated products qualify
  (others set `managedPayments: false`). With it on, don't add `automatic_tax`, `tax_id_collection`,
  `payment_method_types`, shipping or statement-descriptor options: Checkout refuses them.
- The webhook, not the success page, marks a purchase paid. It verifies the signature on the raw body, ignores sessions
  whose `metadata.appUrl` isn't this app's `APP_URL`, and records the event id in `stripe_event` in the same D1 batch as
  its effects. Effects are idempotent upserts that never downgrade a paid purchase. Emails or API calls triggered by an
  event go on a Queue keyed on the event id.
- A full refund or a lost dispute revokes the purchase for good; a partial refund keeps access. Gate what a purchase
  unlocks on `hasPaidPurchase` (status `paid` only).
- Local webhooks: Zach runs
  `stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded,charge.dispute.closed --forward-to localhost:5173/api/stripe/webhook`
  and pastes the printed secret and a test key into `.dev.vars`. The list is `WEBHOOK_EVENTS` in
  `app/lib/stripe-events.ts`; a test keeps this command in step with it.

## Configuration, security and operations

- `wrangler.jsonc`: the top level is **local only**, plus `env.preview` and `env.production`. Bindings, `vars` and
  `secrets` are not inherited: repeat them in every environment.
- A new secret goes into `secrets.required` (all three environments), `.dev.vars.example` (name only) and `parseConfig`
  (`app/lib/config.server.ts`). Only `SENTRY_DSN` and `MAINTENANCE_BANNER` stay out of `secrets.required`, on purpose:
  they are optional and must not block a deploy.
- Cron jobs are in `app/lib/jobs.server.ts`. Zach creates R2 buckets and Queues.
- CSP (`app/lib/security-headers.server.ts`): scripts never get `'unsafe-inline'` or `'unsafe-eval'`; a new third-party
  origin goes into the one matching directive. Static files get their headers from `public/_headers`.
- Log through `log.info("event.name", { fields })`. Never log secrets, tokens, cookies, URLs with query strings or, for
  a bad setting, its value. Errors go through `reportError`; Sentry gets no headers, cookies, bodies or user fields, and
  every string sent is scrubbed of addresses and tokens. Alerts carry no entrant data.
- All mail goes through `getMailer` (`app/lib/mailer.server.ts`), so it is counted, batches per message.

## Tests

- Workers tests use the fake keys in `vitest.config.ts`, never real ones, and stub outbound `fetch` (Stripe, Resend).
  Helpers in `test/workers/helpers.ts`: `createSignedInUser`, `createAppContext`, `routeArgs`, `post`. They run with
  `PUBLIC_SIGNUP` and `CHECKOUT_ENABLED` on.
- Storage is isolated per test file, not per test: use unique emails and ids within a file.
- Write fake Stripe-looking values from parts (`["sk", "test", "x"].join("_")`) so secret scanners stay quiet.

## Rules

- **Secrets**: never read, print or commit `.dev.vars`, `.env` or any real key. Zach pastes every real secret himself
  (`.dev.vars`, `wrangler secret put`). The repo is public: commit nothing secret, not even test keys.
- **Live keys**: never add a live Stripe key (`sk_live_`/`rk_live_`) or set `STRIPE_ALLOW_LIVE_KEYS` to `"true"`. Only
  Zach does that, in production, at launch. The app refuses live keys otherwise.
- **Trademarks**: no Pokémon names, logos or card art (or any other company's) in code, copy, images or test data
  without Zach's written legal OK. (Zach, 2026-12-04)
- **Accounts and servers**: make no changes to Zach's Cloudflare, Stripe, Resend or GitHub settings. Personal accounts
  only, nothing from an employer.
- **Deny rules**: `.claude/settings.json` stops Claude Code from reading `.env*` and `.dev.vars*` (not the `.example`
  files) and from running commands that deploy, roll back, change secrets, write to or export remote D1, write to R2 or
  KV (local too) or Queues, migrate or create accounts on preview or production, change the Stripe account
  (`stripe trigger` too: its events reach every app on it), or discard work, force-push or change GitHub settings. Don't
  run those in any form or with any tool: the file matches command text only, so `sh -c`, scripts, `npx --yes wrangler`,
  `git -C` and the like get past it. Changing that file is Zach's edit. `/code-review` follows `REVIEW.md`. (Zach,
  2026-12-17)
- **Git**: never push to `main`. Branch, open a PR with `--body-file`, turn on auto-merge
  (`gh pr merge <n> --merge --auto`). Run `/code-review` on the diff before committing: high for auth, money and
  security changes.
- **Dependencies**: exact versions only (`.npmrc` has `save-exact`). A new package with an install script needs an entry
  in `allowScripts` in `package.json`; add one only when the script is needed. Held majors: TypeScript 7 until
  typescript-eslint supports it, ESLint 10 until eslint-plugin-jsx-a11y does, `@types/node` on the Node runtime's major
  (24). Dependabot's minor and patch PRs merge themselves once every required check passes; majors wait for a person.
- **Line endings**: LF (`.gitattributes`). On Windows, write files with an editor or tool that keeps LF.

## Known pitfalls

- Port 5173 must be free: `APP_URL` and Better Auth's trusted origin are `http://localhost:5173`.
- First load after installing may show "504 Outdated Optimize Dep" in dev: reload.
- `npm run typegen` after changing `wrangler.jsonc` or adding a route, or types go stale.
- The top-level Wrangler environment refuses to serve on a non-localhost hostname. Never deploy it: always deploy with
  `npm run deploy:preview` or `npm run deploy:production`.
- The deploy scripts refuse anything but a clean `main` that matches `origin/main` (`scripts/check-deploy.ts`): a deploy
  from a stale checkout once left a merged fix off the template's preview. Check `/healthz`'s `commit` after a deploy.
- Locally, verification and reset links are printed in the dev server's terminal.
- Stripe's package prints sourcemap warnings under Vite; `vitest.config.ts` filters them.

## Production

Not set up yet. It follows [docs/deploy.md](docs/deploy.md) with `--env production` and the `:production` scripts, after
setting its database id, `APP_URL` and `EMAIL_FROM` in `wrangler.jsonc` (and `routes` for its host). Live Stripe keys
and `STRIPE_ALLOW_LIVE_KEYS: "true"` come last, from Zach, if Counterlot ever takes payments.
