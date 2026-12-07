/**
 * The pickup counter: type or scan a winner's code, check their photo ID against the name shown, mark it picked up.
 * A handheld barcode scanner types into the field like a keyboard. Shop accounts only, own drawings only.
 */
import { useEffect, useRef } from "react";
import { data, Form, useNavigation } from "react-router";
import { z } from "zod";

import { FormAlert } from "~/components/form-alert";
import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { Field, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { getApp } from "~/lib/app-context.server";
import { MIN_AGE } from "~/lib/drawings";
import { lookupPickup, markPickedUp, pickupSecrets } from "~/lib/drawings.server";
import { formText } from "~/lib/forms";
import { getOwnDrawing, requireSameOrigin, requireShop } from "~/lib/shop.server";
import { site } from "~/lib/site";
import { US_STATES } from "~/lib/states";
import { formatInZone } from "~/lib/zoned-time";

import type { Route } from "./+types/shop.drawings.$id.counter";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Pickup counter · ${site.name}` }, { name: "robots", content: "noindex" }];
}

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { shop: owner } = await requireShop(request, context);
  const row = await getOwnDrawing(context, owner.id, params.id);
  return { id: row.id, productName: row.productName, drawn: row.drawnAt !== null };
}

const CodeInput = z.string().trim().min(1, "Type or scan a pickup code.").max(40, "That's too long for a pickup code.");

type CounterResult =
  | { step: "found"; code: string; name: string; state: string; status: string; deadline: string | null }
  | { step: "done"; name: string }
  | { step: "error"; error: string };

export async function action({ request, params, context }: Route.ActionArgs) {
  const { shop: owner } = await requireShop(request, context);
  requireSameOrigin(request, context);
  const row = await getOwnDrawing(context, owner.id, params.id);
  const app = { db: getApp(context).db, secrets: pickupSecrets(getApp(context).config) };
  const form = await request.formData();
  const parsed = CodeInput.safeParse(formText(form, "code"));
  if (!parsed.success) {
    return data<CounterResult>({ step: "error", error: parsed.error.issues[0]?.message ?? "" }, { status: 400 });
  }
  const code = parsed.data;
  if (formText(form, "intent") === "pickup") {
    const result = await markPickedUp(app, row, code);
    return result.ok
      ? ({ step: "done", name: result.name } satisfies CounterResult)
      : data<CounterResult>({ step: "error", error: result.error }, { status: 409 });
  }
  const found = await lookupPickup(app, row, code);
  if (!found.ok) return data<CounterResult>({ step: "error", error: found.error }, { status: 404 });
  return {
    step: "found",
    code,
    name: found.name,
    state: US_STATES[found.state as keyof typeof US_STATES] ?? found.state,
    status: found.status,
    deadline: found.pickupDeadline ? formatInZone(found.pickupDeadline, row.timeZone) : null,
  } satisfies CounterResult;
}

export default function Counter({ loaderData, actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (actionData?.step !== "found") codeInput.current?.focus();
  }, [actionData]);

  return (
    <div className="flex max-w-xl flex-col gap-6 py-8 sm:py-12">
      <header className="flex flex-col gap-2">
        <p className="text-sm">
          <TextLink to={`/shop/drawings/${loaderData.id}`}>Back to the drawing</TextLink>
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Pickup counter</h1>
        <p className="text-muted-foreground">{loaderData.productName}</p>
      </header>

      {!loaderData.drawn ? (
        <p>Winners get their codes after the draw.</p>
      ) : actionData?.step === "found" ? (
        <section
          aria-labelledby="found-heading"
          className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6"
        >
          <h2 id="found-heading" className="text-xl font-semibold">
            {actionData.name}
          </h2>
          <p className="text-sm text-muted-foreground">Lives in {actionData.state}.</p>
          {actionData.status === "picked_up" ? (
            <FormAlert tone="error" title="Already picked up">
              This code was used already.
            </FormAlert>
          ) : (
            <>
              <p>
                Check a photo ID: the name must match, and they must be {MIN_AGE} or older. Then sell them one at your
                normal posted price.
                {actionData.deadline ? ` Their pickup window ends ${actionData.deadline}.` : ""}
              </p>
              <Form method="post" className="flex flex-wrap gap-3">
                <input type="hidden" name="intent" value="pickup" />
                <input type="hidden" name="code" value={actionData.code} />
                <Button type="submit" size="lg" disabled={busy}>
                  Mark picked up
                </Button>
                <Button asChild variant="outline" size="lg">
                  <a href={`/shop/drawings/${loaderData.id}/counter`}>Cancel</a>
                </Button>
              </Form>
            </>
          )}
        </section>
      ) : (
        <Form
          method="post"
          className="flex flex-col gap-4"
          key={actionData?.step === "done" ? actionData.name : "form"}
        >
          {actionData?.step === "done" ? (
            <FormAlert tone="success" title="Picked up">
              {actionData.name} is marked as picked up.
            </FormAlert>
          ) : null}
          {actionData?.step === "error" ? (
            <FormAlert tone="error" title="Not found">
              {actionData.error}
            </FormAlert>
          ) : null}
          <input type="hidden" name="intent" value="lookup" />
          <Field>
            <FieldLabel htmlFor="code">Pickup code</FieldLabel>
            <Input
              ref={codeInput}
              id="code"
              name="code"
              required
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={20}
              className="h-12 max-w-64 font-mono text-lg tracking-widest uppercase"
            />
          </Field>
          <Button type="submit" size="lg" className="self-start" disabled={busy}>
            Look up the code
          </Button>
        </Form>
      )}
    </div>
  );
}
