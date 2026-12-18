# Review guide

How `/code-review` judges a change in `gebs2180/counterlot` (public): card shops run free release drawings, and
entrants' names and addresses are personal data deleted after 30 days. Decided by Zach, 2026-12-17.

## Always Important

- One shop sees or changes another's data: a `/shop` loader or action without `requireShop` (actions also
  `requireSameOrigin`), or a `drawing` / `entry` query not scoped through `getOwnDrawing` or `drawing.shopId`.
- Auth or session bypass: a protected route without `requireUser` / `requireAdmin` / `requireShop`, a route missing
  from `test/workers/auth-guards.test.ts`, a redirect not through `safeRedirectPath`, `auth.api.*` for user sign-in.
- A draw that can't be checked (order not read from `entry.drawPosition`, an entry confirmed after close or the draw,
  code drifting from `DRAW_METHOD`), or any payment, deposit or purchase path into an entry.
- Email to the wrong person or without consent: an unconfirmed entry mailed, draw or outcome mail for a drawing before
  `AUTOMATIC_RULES_VERSION`, mail not through `getMailer`, or an entrant's data in logs, alerts or Sentry.
- Personal data kept (retention in `app/lib/retention.server.ts` missing a column, a date of birth stored), Stripe
  state wrong, a migration that loses data or a `-- migration-guard` that doesn't hold, or any key in the repo.

## How to report

- Every claim needs a file and line (no line, no finding). Flag the pattern: list every place it occurs.
- Skip `package-lock.json`, generated files (`migrations/meta/`, `app/db/auth-schema.ts`, `worker-configuration.d.ts`)
  and what CI already checks (typecheck, lint, Prettier, tests, build, migration guard).
- Style, naming and wording are Nits. Report five at most; drop the rest.
