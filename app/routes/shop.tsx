/** A shop's home: accept the shop terms once, then see and start drawings. Shop accounts only (requireShop). */
import { desc, eq } from "drizzle-orm";
import { data, Form, Link } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { TextLink } from "~/components/text-link";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { drawing, shop } from "~/db/schema";
import { getApp } from "~/lib/app-context.server";
import { drawingPhase, PHASE_LABEL, TERMS_VERSION } from "~/lib/drawings";
import { formText } from "~/lib/forms";
import { log } from "~/lib/log.server";
import { requireSameOrigin, requireShop } from "~/lib/shop.server";
import { site } from "~/lib/site";
import { formatInZone } from "~/lib/zoned-time";

import type { Route } from "./+types/shop";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Your drawings · ${site.name}` }, { name: "robots", content: "noindex" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { shop: owner } = await requireShop(request, context);
  const rows = await getApp(context)
    .db.select()
    .from(drawing)
    .where(eq(drawing.shopId, owner.id))
    .orderBy(desc(drawing.opensAt));
  return {
    shop: { name: owner.name, city: owner.city, state: owner.state, timeZone: owner.timeZone },
    termsAccepted: owner.termsVersion === TERMS_VERSION,
    drawings: rows.map((row) => ({
      id: row.id,
      productName: row.productName,
      quantity: row.quantity,
      phase: drawingPhase(row),
      closesAt: formatInZone(row.closesAt, row.timeZone),
    })),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { shop: owner } = await requireShop(request, context);
  requireSameOrigin(request, context);
  const form = await request.formData();
  if (formText(form, "intent") !== "accept-terms") return data({ error: "Unknown action." }, { status: 400 });
  if (formText(form, "agree") !== "yes") {
    return data({ error: "Tick the box to agree to the shop terms." }, { status: 400 });
  }
  await getApp(context)
    .db.update(shop)
    .set({ termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION })
    .where(eq(shop.id, owner.id));
  log.info("shop.terms_accepted", { version: TERMS_VERSION });
  return { error: null };
}

export default function ShopHome({ loaderData, actionData }: Route.ComponentProps) {
  const { shop: owner, termsAccepted, drawings } = loaderData;
  return (
    <div className="flex flex-col gap-8 py-8 sm:py-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-semibold tracking-tight">{owner.name}</h1>
          <p className="text-muted-foreground">
            {owner.city}, {owner.state} · times in {owner.timeZone}
          </p>
        </div>
        {termsAccepted ? (
          <Button asChild>
            <Link to="/shop/drawings/new">Start a drawing</Link>
          </Button>
        ) : null}
      </header>

      {termsAccepted ? null : (
        <section aria-labelledby="terms-heading" className="flex max-w-xl flex-col gap-4">
          <h2 id="terms-heading" className="text-xl font-semibold">
            Before your first drawing
          </h2>
          <p>
            Read the <TextLink to="/terms">shop terms</TextLink>. In short: you are the sponsor of your drawings and
            responsible for them, entry is always free, and winners pay only your normal price at pickup.
          </p>
          <Form method="post" className="flex flex-col gap-4">
            {actionData?.error ? (
              <FormAlert tone="error" title="Not yet">
                {actionData.error}
              </FormAlert>
            ) : null}
            <input type="hidden" name="intent" value="accept-terms" />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="agree" value="yes" required className="mt-0.5 size-4 accent-primary" />
              <span>I have read the shop terms and agree to them for {owner.name}.</span>
            </label>
            <Button type="submit" className="self-start">
              Agree and continue
            </Button>
          </Form>
        </section>
      )}

      <section aria-labelledby="drawings-heading" className="flex flex-col gap-3">
        <h2 id="drawings-heading" className="text-xl font-semibold">
          Drawings
        </h2>
        {drawings.length === 0 ? (
          <p className="text-muted-foreground">No drawings yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {drawings.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex flex-col gap-1">
                  <TextLink to={`/shop/drawings/${row.id}`}>{row.productName}</TextLink>
                  <p className="text-sm text-muted-foreground">
                    {row.quantity} available · entries close {row.closesAt}
                  </p>
                </div>
                <Badge variant="secondary">{PHASE_LABEL[row.phase]}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
