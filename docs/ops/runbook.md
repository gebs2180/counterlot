# Operations runbook: Counterlot

What to do when **https://counterlot.autoshed.app** breaks, when someone asks for their data, and how to practise a
restore. Written 2026-12-15 from the lab's live-app ops review (`docs/reviews/2026-12-14-live-app-ops.md` in
`gebs2180/autonomy`). Copied from the template's runbook and adjusted to Counterlot.

Every command runs in Windows PowerShell in this app's folder (`~\projects\counterlot`), on an up-to-date `main`
(`git switch main; git pull`) with `npm.cmd ci` done and Wrangler signed in to the lab account
([deploy.md](../deploy.md), steps 0 and 1). Steps marked **Zach** change something live; the rest only read.
Some sections set a PowerShell variable in one block and use it in the next: run those in the same window.

| What                     | Name                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------ |
| Host                     | `https://counterlot.autoshed.app`                                                    |
| Worker                   | `counterlot-preview`                                                                 |
| Database                 | `counterlot-preview` (binding `DB`, environment `preview`)                           |
| Logs                     | **Workers & Pages > counterlot-preview > Observability**, or `wrangler tail` (below) |
| Mail for users' requests | `privacy@autoshed.app` (to Zach)                                                     |

## When something looks wrong

The lab's health check (`autonomy`, workflow **live-health**, every 30 minutes) emails Zach when a check fails. Its
run page has a table of every check. Then, in this order:

1. **Is it down?** Run the smoke test. It names the failing check:

   ```powershell
   npm.cmd run smoke -- https://counterlot.autoshed.app
   ```

2. **What is it saying?** `/healthz` names a bad setting or a missing migration:

   ```powershell
   curl.exe -s https://counterlot.autoshed.app/healthz
   ```

3. **Did it start at a deploy?** The newest deployment's time against when the trouble started:

   ```powershell
   npx.cmd wrangler deployments list --name counterlot-preview --config wrangler.jsonc
   ```

4. **Live logs** until Ctrl+C. Each user-facing error carries the `X-Request-Id` a user can screenshot:

   ```powershell
   npx.cmd wrangler tail counterlot-preview --format pretty --config wrangler.jsonc
   ```

5. **Is it Cloudflare?** https://www.cloudflarestatus.com/ (Workers and D1).

Then find the incident below. When users are affected, send saved reply 1 the same evening, and reply 2 once it's
fixed.

## The five incidents

### 1. App down

- **You notice:** the health check fails, a user writes, or the smoke test fails.
- **First look:** steps 1–5 above.
- **Likely causes and fixes:**
  - **500 on every page, `config.invalid` in the logs:** a secret is missing or wrong. The log line names it. Put
    it again (Zach) with [deploy.md](../deploy.md), step 6. A Worker that can't start can't log much else.
  - **503 with `checks.migrations` listing files:** the code is newer than the database. Note the bookmark (see
    [Restore](#restore-after-a-bad-change)), then apply them (Zach):

    ```powershell
    npm.cmd run db:migrate:preview
    ```

  - **It started at a deploy:** roll back (Zach), then run the smoke test again:

    ```powershell
    npx.cmd wrangler rollback --name counterlot-preview --message "Down after a deploy" --config wrangler.jsonc
    ```

    A rollback swaps code and config only: migrations and secrets stay ([deploy.md](../deploy.md), step 10).

  - **Error 1027 on every app at once:** the lab account's free daily request limit (100,000). Every app is down
    until midnight UTC; nothing to fix in the code. Send saved reply 1. Moving to Workers Paid is Zach's call.
  - **`exceededCpu` in the logs:** a request went over the free plan's 10 ms of CPU. Note which path; a session can
    look at it.
  - **Cloudflare's status page shows an incident:** wait it out; send saved reply 1 if users are affected.
  - **A cron step failed, or the 08:00 UTC daily summary didn't arrive:** Counterlot's own alerts email
    `ADMIN_EMAILS` when a cron step fails (at most hourly, recorded in `ops_failure`) and send a daily summary. A
    missing summary means the cron stopped, or Resend refused the mail. The cron draws closed drawings and sends
    winners' emails every 5 minutes, and deletes entrants' data daily. Look for `cron.failed`,
    `drawing.auto_draw_failed` and `retention.failed`:

    ```powershell
    npx.cmd wrangler tail counterlot-preview --format pretty --search failed --config wrangler.jsonc
    ```

    And the recorded failures (read-only):

    ```powershell
    npx.cmd wrangler d1 execute counterlot-preview --remote --config wrangler.jsonc --env preview --command "SELECT step, drawing_id, error_class, alerted, created_at FROM ops_failure ORDER BY created_at DESC LIMIT 20"
    ```

- **Who to tell:** affected users (saved replies 1 and 2); the lab's main session, so it lands in the notes.

### 2. Data wrong

- **You notice:** a user says a record is missing, doubled or changed, or the admin page shows something odd.
- **First look:** the user's request ID and time; what changed near then (a deploy, a migration):

  ```powershell
  npx.cmd wrangler deployments list --name counterlot-preview --config wrangler.jsonc
  ```

- **Before touching anything**, note the current bookmark, so you can always get back to now:

  ```powershell
  npx.cmd wrangler d1 time-travel info counterlot-preview --config wrangler.jsonc
  ```

- **Likely causes:** a bug, a bad migration, or the user's own edit.
- **Fix:**
  - If it's still getting worse, stop new writes first: roll back to the version before the change (incident 1).
  - If a few rows are wrong, fix them by hand with `wrangler d1 execute`, with the user's OK. A session writes the
    SQL and its read-only `SELECT` check first.
  - Only if the whole database is wrong, restore it ([Restore](#restore-after-a-bad-change)). That rolls back
    **everyone's** changes since then, not just the broken ones.
- **Who to tell:** the user (saved replies 1 and 2), and say plainly what was lost, if anything.

### 3. Email not arriving

- **You notice:** a user says the sign-up or password email never came.
- **First look:** Resend (shared by every project on the account) > **Emails**: search the address, read the status
  (delivered, bounced, complained, or not there at all). Then the Worker's side, while the user tries again:

  ```powershell
  npx.cmd wrangler tail counterlot-preview --format pretty --search email --config wrangler.jsonc
  ```

  `email.sent` means Resend took it; `auth.email.failed` means it didn't, and the line says why.

- **Likely causes:**
  - **HTTP 429 from Resend:** the daily or monthly quota (on the free plan, 100 a day shared by every app and
    project on the account). Resend doesn't queue or retry it: the email is lost. Wait for the next UTC day, or
    Zach moves the plan up.
  - **Bounced:** a typo in the address, or a full mailbox.
  - **Delivered, but not seen:** the spam folder.
  - **Resend paused the account** (bounces over 4% or complaints over 0.08%): Resend's dashboard says so. Every app
    and project on the account stops sending.
  - **The domain's mail records changed:** Resend > **Domains > autoshed.app** no longer shows Verified.
- **Fix:** ask the user to check spam; have them request the email again once the cause is gone.
- **Who to tell:** the user. If it's quota or a paused account, the main session too: every project is hit.

### 4. Stripe webhook failing

Checkout is off in Counterlot's preview on 2026-12-15 (`CHECKOUT_ENABLED` is `"false"`), so this can't happen yet.
It applies once checkout is on.

- **You notice:** a user paid but has no access, or Stripe emails about failing deliveries.
- **First look:** Stripe (Autoshed account, test mode) > **Developers > Webhooks >** this app's destination
  (`https://counterlot.autoshed.app/api/stripe/webhook`) **> Event deliveries**: the failing events and the status the
  app answered. Then the Worker's side:

  ```powershell
  npx.cmd wrangler tail counterlot-preview --format pretty --search stripe --config wrangler.jsonc
  ```

- **Likely causes:**
  - `stripe.webhook.signature_invalid` (answers 400): the signing secret in the Worker isn't this destination's.
    Put the destination's secret again (Zach), [deploy.md](../deploy.md) step 6, `STRIPE_WEBHOOK_SECRET`.
  - 5xx answers: the app is down (incident 1) or `stripe.webhook.failed` names a bug.
- **Fix:** once it answers 200 again, open each failed event in the destination and **Resend** it. The handler is
  idempotent: a resent event that was already handled changes nothing. Stripe retries by itself for up to three
  days in live mode.
- **Who to tell:** each user who paid without getting access (saved reply 2 once they have it).

### 5. Abuse or spam sign-ups

- **You notice:** the admin page's waitlist fills with junk, or Resend's volume jumps.
- **First look:** `/admin` (counts by source); Cloudflare > **Turnstile >** this app's widget (how many solves were
  rejected); Resend > **Emails** (volume, bounces, complaints); the logs for `waitlist.rate_limited`,
  `turnstile.rejected` and `waitlist.honeypot`.
- **Likely cause:** a script posting the public form. Counterlot has a second public form, a drawing's entry form:
  each entry sends a confirmation email, so junk entries cost Resend quota for every project. Its logs say
  `entry.rate_limited` and `entry.honeypot`. It has no switch: if entries are being abused, ask a session for a fix
  PR, and tell the shop.
- **Fix (Zach):** switch the waitlist or sign-up form off at once in the dashboard: **Workers & Pages >
  counterlot-preview > Settings > Variables and Secrets**, set `WAITLIST_ENABLED` (or `PUBLIC_SIGNUP` for sign-up)
  to `false`, and **Deploy**. The next `npm.cmd run deploy:preview` puts back what `wrangler.jsonc` says, so ask a
  session for a PR that sets the same value there, or that tightens the limits instead. Delete the junk rows from
  `/admin`. Then check Resend's bounce and complaint rates: spam sign-ups that triggered mail hurt them for every
  project.
- **Who to tell:** the main session.

## Restore after a bad change

D1 Time Travel can put the whole database back to any minute in the last 7 days (30 on Workers Paid). A restore
**overwrites the database in place**, loses every change made after that minute, and cancels running queries. It can
be undone: the restore prints the bookmark of the state it replaced. Time Travel doesn't survive deleting the
database.

1. Save the current state's bookmark and an export first, outside the repository (the file holds users' email
   addresses and password hashes; the export blocks the database for a moment while it runs):

   ```powershell
   npx.cmd wrangler d1 time-travel info counterlot-preview --config wrangler.jsonc
   ```

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\db-exports" | Out-Null; npx.cmd wrangler d1 export counterlot-preview --remote --config wrangler.jsonc --env preview --output "$HOME\db-exports\counterlot-preview-$(Get-Date -Format yyyyMMdd-HHmm).sql"
   ```

2. Pick the minute to go back to, in UTC, and restore (**Zach**). Wrangler names the database and asks before it
   overwrites anything: answer `y` only if the name is `counterlot-preview`. Write down the "previous bookmark" it
   prints: restoring to that undoes this restore.

   ```powershell
   $when = Read-Host "Restore to (UTC, like 2026-12-18T21:00:00Z)"; npx.cmd wrangler d1 time-travel restore counterlot-preview --timestamp $when --config wrangler.jsonc
   ```

3. Run the smoke test, then check the data the user reported.

## Restore drill

The restore drill runs only on the golden template's database (`app-template-preview`), which holds no real data:
the steps are in `docs/ops/runbook.md` in `gebs2180/app-template`, "Restore drill". Never practise a restore on
`counterlot-preview`: use [Restore](#restore-after-a-bad-change) here only for a real incident.

## Requests for a person's data

A user writes to `privacy@autoshed.app` asking for a copy of their data, or for it to be deleted. Until export and
delete are buttons in the app, Zach does each by hand with the commands below.

1. **Answer the same day** that it's received (saved reply 3 or 4 comes later). How fast it's done is Zach's promise
   to set (ops review, decision 5); until he does, aim for within a week.
2. **Check it's them:** only act on a request from the address the account or waitlist row uses. If it comes from
   another address, reply to the account's address and ask them to confirm from there.
3. **Log it** in the private folder (`~\projects\autoshed-private`), not in this repository: the date received, the
   app, export or delete, the date done, and for a delete the bookmark from before it. No email address in the log.

The SQL below matches this repository's tables. If the app adds a table that holds personal data, add it here in the
same PR.

Set the address once, in one PowerShell window (it's lowercased, and quotes are escaped for SQL):

```powershell
$email = (Read-Host "The requester's email address").Trim().ToLower(); $q = $email.Replace("'", "''"); $email
```

### Export

Counterlot holds three kinds of people:

- **Shop owners:** an account (name, email, when), sign-in sessions (with the IP address and browser they signed in
  from), their shop (name, address, contact email, time zone, terms accepted) and its drawings.
- **Entrants:** one entry per drawing (email, name, state, when they confirmed, whether they won and picked up). No
  account. The app already deletes the email, name and state 30 days after a drawing's pickup ends.
- **Waitlist:** a shop's email, optional shop name and city, and where they came from.

Entries are matched on the email as typed, lowercased: an entrant who used `First.Last@gmail.com` and writes from
`firstlast@gmail.com` won't match, so ask which address they entered with. Password hashes are left out. This writes
one JSON file outside the repository:

```powershell
New-Item -ItemType Directory -Force "$HOME\data-requests" | Out-Null; $out = "$HOME\data-requests\counterlot-export-$(Get-Date -Format yyyyMMdd-HHmm).json"; npx.cmd wrangler d1 execute counterlot-preview --remote --config wrangler.jsonc --env preview --json --command "SELECT id, name, email, email_verified, created_at, updated_at FROM user WHERE email = '$q'; SELECT s.created_at, s.updated_at, s.expires_at, s.ip_address, s.user_agent FROM session s JOIN user u ON u.id = s.user_id WHERE u.email = '$q'; SELECT sh.name, sh.city, sh.state, sh.pickup_address, sh.contact_email, sh.time_zone, sh.terms_accepted_at, sh.terms_version, sh.created_at FROM shop sh JOIN user u ON u.id = sh.user_id WHERE u.email = '$q'; SELECT d.slug, d.product_name, d.quantity, d.opens_at, d.closes_at, d.drawn_at, d.entry_count FROM drawing d JOIN shop sh ON sh.id = d.shop_id JOIN user u ON u.id = sh.user_id WHERE u.email = '$q'; SELECT d.product_name, d.slug, e.email, e.name, e.state, e.confirmed_at, e.win_status, e.pickup_deadline, e.picked_up_at, e.created_at FROM entry e JOIN drawing d ON d.id = e.drawing_id WHERE lower(e.email) = '$q'; SELECT email, shop_name, city, utm_source, created_at FROM waitlist WHERE email = '$q'" | Out-File -Encoding utf8 $out; $out
```

Times are milliseconds since 1970 (UTC). Read the file once, attach it to saved reply 3, then delete it:

```powershell
Remove-Item $out
```

### Delete

1. Note the bookmark, so a mistake can be undone (it goes in the log):

   ```powershell
   npx.cmd wrangler d1 time-travel info counterlot-preview --config wrangler.jsonc
   ```

2. See what will go (read-only). Each count should be what you expect; if all are 0, the address isn't in the app:

   ```powershell
   npx.cmd wrangler d1 execute counterlot-preview --remote --config wrangler.jsonc --env preview --command "SELECT (SELECT count(*) FROM user WHERE email = '$q') AS accounts, (SELECT count(*) FROM shop WHERE user_id IN (SELECT id FROM user WHERE email = '$q')) AS shops, (SELECT count(*) FROM entry WHERE lower(email) = '$q') AS entries, (SELECT count(*) FROM entry e JOIN drawing d ON d.id = e.drawing_id WHERE lower(e.email) = '$q' AND e.win_status = 'won' AND e.picked_up_at IS NULL AND e.pickup_deadline > CAST(strftime('%s','now') AS INTEGER) * 1000) AS open_wins, (SELECT count(*) FROM waitlist WHERE email = '$q') AS waitlist_rows"
   ```

   - **`shops` is more than 0:** stop. Deleting a shop owner's account deletes the shop, its drawings and every
     entrant's record with them. The command in step 3 leaves a shop owner's account alone; ask the main session
     to plan that case with the shop (its terms apply).
   - **`open_wins` is more than 0:** they won and can still pick up. Deleting removes their pickup code, so the
     shop can't check them in. Ask first whether they want to give up the prize.

3. Delete (**Zach**). An entry in a drawing not yet drawn is removed. An entry in a drawn drawing keeps its number
   and outcome, so the published draw can still be rerun, and loses the email, name, state and codes, as the 30-day
   purge does. The account (if it owns no shop) and the waitlist row are deleted.

   ```powershell
   npx.cmd wrangler d1 execute counterlot-preview --remote --config wrangler.jsonc --env preview --command "DELETE FROM entry WHERE lower(email) = '$q' AND drawing_id IN (SELECT id FROM drawing WHERE drawn_at IS NULL); UPDATE entry SET email = NULL, normalized_email = NULL, name = NULL, state = NULL, confirm_token_hash = NULL, confirm_token_expires_at = NULL, pickup_code_hash = NULL WHERE lower(email) = '$q'; DELETE FROM verification WHERE identifier = '$q' OR value IN (SELECT u.id FROM user u WHERE u.email = '$q' AND NOT EXISTS (SELECT 1 FROM shop s WHERE s.user_id = u.id)); DELETE FROM session WHERE user_id IN (SELECT u.id FROM user u WHERE u.email = '$q' AND NOT EXISTS (SELECT 1 FROM shop s WHERE s.user_id = u.id)); DELETE FROM account WHERE user_id IN (SELECT u.id FROM user u WHERE u.email = '$q' AND NOT EXISTS (SELECT 1 FROM shop s WHERE s.user_id = u.id)); DELETE FROM note WHERE user_id IN (SELECT u.id FROM user u WHERE u.email = '$q' AND NOT EXISTS (SELECT 1 FROM shop s WHERE s.user_id = u.id)); UPDATE purchase SET user_id = NULL WHERE user_id IN (SELECT u.id FROM user u WHERE u.email = '$q' AND NOT EXISTS (SELECT 1 FROM shop s WHERE s.user_id = u.id)); DELETE FROM user WHERE email = '$q' AND NOT EXISTS (SELECT 1 FROM shop s WHERE s.user_id = user.id); DELETE FROM waitlist WHERE email = '$q'"
   ```

4. Run step 2 again: every count should be 0 (a shop owner's `accounts` and `shops` stay until that case is
   planned).
5. Outside the database: if they paid, Stripe > **Customers**, find them, and delete the customer unless a payment
   is still refundable or disputed. Resend's log of mail sent to them expires on Resend's own schedule.
6. Send saved reply 4. It says what is still kept: Time Travel copies for up to 7 days, and any export file until
   it's deleted.

## Saved replies

Drafts for Zach to edit before first use. Sent by Zach, from his own mail, never by a session. Replace the words in
square brackets while writing; there are no commands here.

**1. We're looking at it**

> Thanks for telling me. I can see the problem and I'm working on it now. I'll write again as soon as it's fixed,
> and by [tomorrow evening] either way. Nothing you've saved is lost.

(Drop the last sentence unless you've checked it's true.)

**2. It's fixed**

> It's fixed: [one line on what was wrong, in plain words]. [If anything was lost: what, and what you did about
> it.] Sorry for the trouble, and thanks again for saying something. If you see it again, just reply here.

**3. Here's your export**

> Here's everything [app name] holds about you, attached as a file: your account, sign-ins, [notes/records] and
> purchases. It doesn't include card details, which only Stripe, our payment processor, holds. If you'd like any of
> it deleted, just reply.

**4. Your data is deleted**

> Done: your account and everything in it are deleted from [app name]. Backups that still hold a copy expire within
> 7 days, and payment records stay with Stripe, our payment processor. You don't need to do anything else.

**5. We're shutting this down**

> [App name] is closing on [date, at least 30 days away]. Until then everything works as it does now. Before that
> date you can [export your data from the app / reply and I'll send you a copy]. After it, everything is deleted.
> Thank you for trying it.

## After an incident

Two lines to the main session: what happened, when it started and ended, and what would have caught it sooner. If a
step here was wrong or missing, a session fixes this file.
