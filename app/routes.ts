import { type RouteConfig, index, route } from "@react-router/dev/routes";

/**
 * Route table. Pages that need a signed-in user call `requireUser` in their loader AND action (see auth.server.ts);
 * test/workers/auth-guards.test.ts lists them, so add new protected pages there too.
 */
export default [
  index("routes/home.tsx"),
  route("terms", "routes/terms.tsx"),

  // Public drawing pages (no sign-in)
  route("d/:slug", "routes/d.$slug.tsx"),
  route("d/:slug/confirm", "routes/d.$slug.confirm.tsx"),
  route("d/:slug/rules", "routes/d.$slug.rules.tsx"),
  route("d/:slug/results", "routes/d.$slug.results.tsx"),

  // Auth pages
  route("sign-up", "routes/sign-up.tsx"),
  route("sign-in", "routes/sign-in.tsx"),
  route("forgot-password", "routes/forgot-password.tsx"),
  route("reset-password", "routes/reset-password.tsx"),
  route("verify-email", "routes/verify-email.tsx"),

  // Signed-in pages
  route("dashboard", "routes/dashboard.tsx"),
  route("checkout/success", "routes/checkout-success.tsx"),

  // Shop accounts only (requireShop), each shop's own drawings only
  route("shop", "routes/shop.tsx"),
  route("shop/drawings/new", "routes/shop.drawings.new.tsx"),
  route("shop/drawings/:id", "routes/shop.drawings.$id.tsx"),
  route("shop/drawings/:id/counter", "routes/shop.drawings.$id.counter.tsx"),
  route("shop/drawings/:id/sign", "routes/shop.drawings.$id.sign.tsx"),
  route("shop/drawings/:id/results.csv", "routes/shop.drawings.$id.results-csv.ts"),

  // Owner only (requireAdmin)
  route("admin", "routes/admin.tsx"),

  // Resource routes (no UI)
  route("admin/waitlist.csv", "routes/admin.waitlist-csv.ts"),
  route("api/auth/*", "routes/api.auth.ts"),
  route("api/stripe/webhook", "routes/api.stripe-webhook.ts"),
  route("healthz", "routes/healthz.ts"),
] satisfies RouteConfig;
