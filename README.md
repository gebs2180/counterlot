# Counterlot

Fair, verified drawings for scarce trading card releases, with pickup at your shop counter.

Built from [gebs2180/app-template](https://github.com/gebs2180/app-template), the golden template of the
Autonomous App Lab: a server-rendered React app on Cloudflare Workers with accounts, a database and payments.
The lab's plan and decisions live in [gebs2180/autonomy](https://github.com/gebs2180/autonomy).

- **Web**: React Router 8 (framework mode) on Cloudflare Workers, React 19, TypeScript (strict), Vite
- **UI**: shadcn/ui and Tailwind CSS, designed in [DESIGN.md](DESIGN.md), WCAG 2.2 AA
- **Data**: Cloudflare D1 through Drizzle ORM, with migrations
- **Accounts**: Better Auth (email and password, email verification, password reset), email through Resend
- **Payments**: Stripe Checkout in test mode, with a signed, idempotent webhook
- **Ops**: `/healthz`, strict security headers (nonce-based CSP, HSTS), JSON logs, CI and Dependabot

Working on the code? Start with [CLAUDE.md](CLAUDE.md): commands, how to add tables and pages, the rules, and the
new-app checklist.

## Run it locally

Needs Node 24 (see `.nvmrc`). On Windows, use `npm.cmd` in PowerShell.

```sh
npm install
npm run setup      # .dev.vars with a generated auth secret, plus the local database
npm run dev        # http://localhost:5173
```

For now the app is a landing page and waitlist: public sign-up is off. `npm run db:seed` makes a local demo account
(to open `/admin` with it, put its address in `ADMIN_EMAILS` in `.dev.vars`). To work on sign-up or checkout, set
`PUBLIC_SIGNUP` or `CHECKOUT_ENABLED` to `"true"` in the top level of `wrangler.jsonc`.

### Optional: Stripe test checkout and real email

Add these to `.dev.vars` yourself (never commit them):

| Name                    | Value                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`     | A Stripe **test** secret key (`sk_test_...`) or restricted test key (`rk_test_...`) |
| `STRIPE_WEBHOOK_SECRET` | The `whsec_...` that the `stripe listen` command below prints                       |
| `RESEND_API_KEY`        | A Resend API key; leave empty to keep printing emails in the terminal               |

Forward webhooks with the Stripe CLI (it requires `--events`; these are the events the webhook handles):

```sh
stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded,charge.dispute.closed --forward-to localhost:5173/api/stripe/webhook
```

Restart `npm run dev` after editing `.dev.vars`. Live Stripe keys are refused outside production.

## Scripts

| Script                                        | Purpose                                               |
| --------------------------------------------- | ----------------------------------------------------- |
| `dev`, `build`, `preview`                     | Develop, build, serve the build locally               |
| `typecheck`, `lint`, `format`, `test`         | Quality checks (CI runs typecheck, lint, test, build) |
| `smoke -- <url>`                              | Read-only checks against a running app                |
| `db:generate`, `db:migrate:local`, `db:seed`  | Database changes and local data                       |
| `db:migrate:preview`, `db:migrate:production` | Apply migrations remotely (Zach)                      |
| `deploy:preview`, `deploy:production`         | Build for the environment and deploy (Zach)           |
| `new-app -- <slug> "<Name>" "<description>"`  | Rename a fresh copy into a new app                    |

## Environments

`wrangler.jsonc` defines local (top level), `preview` and `production`. Each deployed environment has its own D1
database and secrets (`BETTER_AUTH_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `ADMIN_EMAILS`,
`TURNSTILE_SECRET_KEY`), set with `npx wrangler secret put <NAME> --env <environment>`. The Worker validates its configuration on every request
and refuses to serve with a missing secret, a placeholder value or a live Stripe key outside production.

The preview's address is https://counterlot.autoshed.app. [docs/deploy.md](docs/deploy.md) is the runbook for deploying
it and tearing it down.
