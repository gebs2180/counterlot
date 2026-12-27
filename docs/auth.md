# Accounts and sign-in

How accounts work.
The rules that always apply are in [AGENTS.md](../AGENTS.md). If this file contradicts it, AGENTS.md wins: report it.

## Auth

- Config: `app/lib/auth-config.server.ts`. Email verification is required before sign-in; passwords are 15 to 128
  characters (`MIN_PASSWORD_LENGTH`, following NIST SP 800-63B rev. 4 for a password that is the only factor);
  sign-in, sign-up and email endpoints are rate limited (counters in D1).
- Auth forms call Better Auth from the browser (`app/lib/auth-client.ts`) so its origin checks and rate limits
  apply. Server-side `auth.api.*` calls skip both: don't use them for user-facing sign-in or sign-up.
- Sign-up makes no account for an address in `ADMIN_EMAILS`, and answers as it does for an address that already has
  one. A shop's account comes from `npm run shop:create`, whose "Set your password" link is a Better Auth reset token
  valid 7 days ([drawings.md](drawings.md)).
- After changing Better Auth options or plugins, regenerate its tables:
  `npx auth@1.7.29 generate --config scripts/auth-schema.config.ts --output app/db/auth-schema.ts --yes`, then
  `npm run db:generate`.
- The emailed confirmation link works in one step only in the browser that signed up (a signed cookie,
  `app/lib/email-confirmation.server.ts`). Opened anywhere else, it leads to `/reset-password?confirm=1`: the person
  chooses a password, which replaces the one typed at sign-up and confirms the address. Any completed password reset
  confirms the address too. Keep it so: a password typed before the address was confirmed proves nothing.
- Locally, verification and reset links are printed in the dev server's terminal.
