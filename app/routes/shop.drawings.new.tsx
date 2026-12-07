/** Start a drawing. Shop accounts that accepted the current shop terms only. */
import { data, redirect } from "react-router";

import { DrawingForm } from "~/components/drawing-form";
import { getApp } from "~/lib/app-context.server";
import { TERMS_VERSION } from "~/lib/drawings";
import { createDrawing, formValues, parseDrawing } from "~/lib/drawings.server";
import { requireSameOrigin, requireShop } from "~/lib/shop.server";
import { site } from "~/lib/site";
import { ALWAYS_EXCLUDED } from "~/lib/states";

import type { Route } from "./+types/shop.drawings.new";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Start a drawing · ${site.name}` }, { name: "robots", content: "noindex" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { shop: owner } = await requireShop(request, context);
  if (owner.termsVersion !== TERMS_VERSION) throw redirect("/shop");
  return { timeZone: owner.timeZone };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { shop: owner } = await requireShop(request, context);
  requireSameOrigin(request, context);
  if (owner.termsVersion !== TERMS_VERSION) {
    return data({ error: "Agree to the shop terms first.", values: null }, { status: 403 });
  }
  const values = formValues(await request.formData());
  const parsed = parseDrawing(values, owner.timeZone);
  if (!parsed.ok) return data({ error: parsed.error, values }, { status: 400 });
  const created = await createDrawing(getApp(context).db, owner, parsed.rules);
  throw redirect(`/shop/drawings/${created.id}`);
}

export default function NewDrawing({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <div className="flex flex-col gap-6 py-8 sm:py-12">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight">Start a drawing</h1>
        <p className="max-w-2xl text-muted-foreground">
          You can change it until entries open. After that the rules are fixed.
        </p>
      </header>
      <DrawingForm
        defaults={
          actionData?.values ?? {
            productName: "",
            quantity: "",
            opensAt: "",
            closesAt: "",
            pickupStartsAt: "",
            pickupEndsAt: "",
            excludedStates: [...ALWAYS_EXCLUDED],
          }
        }
        error={actionData?.error ?? null}
        timeZone={loaderData.timeZone}
        submitLabel="Create the drawing"
      />
    </div>
  );
}
