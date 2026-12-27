# Decisions

Each with who made it and when. New decisions go here; one that sets a rule also gets a line in
[AGENTS.md](../AGENTS.md), which wins if the two differ.

- Stack: React Router on Workers, React + shadcn/ui + Tailwind, D1 through Drizzle, Better Auth, R2/Queues/Cron,
  Stripe test mode; apps outgrowing D1 move to Postgres through Hyperdrive. Rejected: Next.js via OpenNext,
  Vercel, a Spring Boot service per app. (Zach, 2026-12-04)
- The trademark rule is in [AGENTS.md](../AGENTS.md), "Rules". (Zach, 2026-12-04)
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

## Background on the deny rules

The full text behind the short version in [AGENTS.md](../AGENTS.md), "Rules".

- **Deny rules**: `.claude/settings.json` stops Claude Code from reading `.env*` and `.dev.vars*` (not the `.example`
  files) and from running commands that deploy, roll back, change secrets, write to or export remote D1, write to R2
  or KV (local too) or Queues, migrate or create accounts on preview or production, change the Stripe account, or
  discard work, force-push or change GitHub settings; each rule is written for Bash and for PowerShell. They match
  command text only: `sh -c`, scripts, `npx --yes wrangler`, `npm exec`, `git -C`, full binary paths, `Get-Content`
  and other tools get past them, so the rules in `AGENTS.md` still apply. Rules load when a session starts. Changing the file
  is Zach's edit (sessions are denied it). `/code-review` follows `REVIEW.md`. (Zach, 2026-12-17)
