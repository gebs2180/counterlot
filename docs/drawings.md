# Drawings

How shops, entries, the draw, pickup and the scheduled jobs work.
The rules that always apply are in [AGENTS.md](../AGENTS.md). If this file contradicts it, AGENTS.md wins: report it.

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
