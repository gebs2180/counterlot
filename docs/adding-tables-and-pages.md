# Adding tables and pages

The steps for a new database table, page or route.
The rules that always apply are in [AGENTS.md](../AGENTS.md). If this file contradicts it, AGENTS.md wins: report it.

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
