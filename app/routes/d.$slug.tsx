/** The public entry page for one drawing: what it is, who can enter, and the free entry form. */
import { useEffect, useRef } from "react";
import { data, Form, useNavigation } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { NativeSelect } from "~/components/native-select";
import { TextLink } from "~/components/text-link";
import { Turnstile } from "~/components/turnstile";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { getApp } from "~/lib/app-context.server";
import { DRAWING_LIMITS, MIN_AGE, PER_WINNER_LIMIT, PHASE_LABEL, PRICE_NOTE } from "~/lib/drawings";
import { createMailer } from "~/lib/email.server";
import { submitEntry } from "~/lib/entries.server";
import { drawingText, getDrawingBySlug, publicDrawing } from "~/lib/public-drawing.server";
import { site } from "~/lib/site";
import { STATE_CODES, US_STATES } from "~/lib/states";
import { HONEYPOT_FIELD } from "~/lib/waitlist";

import type { Route } from "./+types/d.$slug";

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: `Drawing not found · ${site.name}` }];
  const { drawing } = loaderData;
  return [
    { title: `${drawing.productName} release drawing at ${drawing.sponsorName} · ${site.name}` },
    { name: "description", content: `Free release drawing for ${drawing.productName}. Pickup at the counter.` },
    { name: "robots", content: "noindex" },
  ];
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const { db, config } = getApp(context);
  const row = await getDrawingBySlug(db, params.slug);
  return {
    drawing: publicDrawing(row),
    text: drawingText(row),
    turnstileSiteKey: config.turnstile?.siteKey ?? null,
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const app = getApp(context);
  const row = await getDrawingBySlug(app.db, params.slug);
  const result = await submitEntry(app, createMailer(app.config, site.name), request, await request.formData(), row);
  return result.entered ? result : data(result, { status: result.status });
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export default function DrawingPage({ loaderData, actionData }: Route.ComponentProps) {
  const { drawing, text } = loaderData;
  return (
    <div className="flex flex-col gap-10 py-10 sm:py-14">
      <header className="flex flex-col items-start gap-4">
        <Badge variant="secondary">{PHASE_LABEL[drawing.phase]}</Badge>
        <h1 className="max-w-2xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
          {drawing.productName}: release drawing at {drawing.sponsorName}
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          Free to enter, one entry per person and email address. Winners buy at the counter. No purchase necessary.
        </p>
      </header>

      <div className="grid gap-8 md:grid-cols-[3fr_2fr]">
        <section aria-labelledby="details-heading" className="flex flex-col gap-4">
          <h2 id="details-heading" className="text-xl font-semibold">
            The details
          </h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="font-medium">Available</dt>
            <dd>
              {drawing.quantity}, {PER_WINNER_LIMIT} per winner
            </dd>
            <dt className="font-medium">Price</dt>
            <dd>{PRICE_NOTE}. Winners don&apos;t have to buy.</dd>
            <dt className="font-medium">Entries open</dt>
            <dd>{text.opensAt}</dd>
            <dt className="font-medium">Entries close</dt>
            <dd>{text.closesAt}</dd>
            <dt className="font-medium">Pickup</dt>
            <dd>
              {text.pickupStartsAt} to {text.pickupEndsAt}, at {drawing.sponsorAddress}
            </dd>
            <dt className="font-medium">Who can enter</dt>
            <dd>
              US residents {MIN_AGE} or older, except residents of {text.excludedStates}.
            </dd>
          </dl>
          <p className="text-sm">
            <TextLink to={`/d/${drawing.slug}/rules`}>Read the official rules</TextLink>
          </p>

          <Card size="sm">
            <CardHeader>
              <CardTitle>
                <h3 className="text-base font-semibold">A draw you can check</h3>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">
              <p>
                Winners are picked by a random draw from a secret seed. Its fingerprint (SHA-256 hash) is published here
                before entries open, and the seed is published after the draw, so anyone can check that nothing changed.
              </p>
              <p className="font-mono text-xs break-all text-foreground">{drawing.seedHash}</p>
              <p>
                <TextLink to={`/d/${drawing.slug}/results`}>
                  {drawing.phase === "drawn" ? "See the results" : "How the draw works"}
                </TextLink>
              </p>
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="enter-heading" className="flex flex-col gap-4">
          <h2 id="enter-heading" className="text-xl font-semibold">
            Enter
          </h2>
          {drawing.phase === "scheduled" ? (
            <p className="text-muted-foreground">Entries open {text.opensAt}.</p>
          ) : drawing.phase !== "open" ? (
            <p className="text-muted-foreground">Entries are closed.</p>
          ) : actionData?.entered ? (
            <FormAlert tone="success" title="Check your email">
              You&apos;re not entered yet. Open the link we emailed you, then press the &ldquo;Confirm my entry&rdquo;
              button on the page that opens. Your entry counts only after you press it, before entries close.
            </FormAlert>
          ) : (
            <EntryForm loaderData={loaderData} actionData={actionData} />
          )}
        </section>
      </div>
    </div>
  );
}

function EntryForm({ loaderData, actionData }: Pick<Route.ComponentProps, "loaderData" | "actionData">) {
  const navigation = useNavigation();
  const submitting = navigation.state !== "idle" && navigation.formMethod === "POST";
  const failed = actionData && !actionData.entered ? actionData : null;
  const values = failed?.values ?? {};
  // After a refusal, put every field back to what the server returned: the date of birth is never returned, so it
  // has to be typed again, and under 13 nothing is.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (actionData && !actionData.entered) form.current?.reset();
  }, [actionData]);
  return (
    <Form ref={form} method="post" preventScrollReset className="flex flex-col gap-6">
      {failed ? (
        <FormAlert tone="error" title="Couldn't enter you">
          {failed.error}
        </FormAlert>
      ) : null}
      {/* Honeypot: off screen, out of the tab order and hidden from screen readers. */}
      <div className="absolute -left-[10000px]" aria-hidden="true">
        <label htmlFor={HONEYPOT_FIELD}>Leave this empty</label>
        <input id={HONEYPOT_FIELD} name={HONEYPOT_FIELD} type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            spellCheck={false}
            maxLength={DRAWING_LIMITS.email}
            defaultValue={values.email}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="name">Name</FieldLabel>
          <Input
            id="name"
            name="name"
            autoComplete="name"
            required
            maxLength={DRAWING_LIMITS.entrantName}
            defaultValue={values.name}
            aria-describedby="name-hint"
          />
          <FieldDescription id="name-hint">As it appears on your photo ID: you show it at pickup.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="state">State you live in</FieldLabel>
          <NativeSelect id="state" name="state" required defaultValue={values.state ?? ""}>
            <option value="" disabled>
              Choose a state
            </option>
            {STATE_CODES.map((code) => (
              <option key={code} value={code}>
                {US_STATES[code]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <FieldSet>
          <FieldLegend variant="label">Date of birth</FieldLegend>
          <div className="grid grid-cols-[2fr_1fr_1.3fr] gap-3">
            <Field>
              <FieldLabel htmlFor="birthMonth">Month</FieldLabel>
              <NativeSelect id="birthMonth" name="birthMonth" required defaultValue="" autoComplete="bday-month">
                <option value="" disabled>
                  Month
                </option>
                {MONTHS.map((month, index) => (
                  <option key={month} value={index + 1}>
                    {month}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="birthDay">Day</FieldLabel>
              <Input
                id="birthDay"
                name="birthDay"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={2}
                required
                autoComplete="bday-day"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="birthYear">Year</FieldLabel>
              <Input
                id="birthYear"
                name="birthYear"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                required
                autoComplete="bday-year"
              />
            </Field>
          </div>
        </FieldSet>
      </FieldGroup>
      {loaderData.turnstileSiteKey ? <Turnstile siteKey={loaderData.turnstileSiteKey} attempt={actionData} /> : null}
      <Button type="submit" size="lg" className="self-start" disabled={submitting}>
        {submitting ? "Entering…" : "Enter the drawing"}
      </Button>
      <p className="text-sm text-muted-foreground">
        Entering is free and you agree to the{" "}
        <TextLink to={`/d/${loaderData.drawing.slug}/rules`}>official rules</TextLink>. We keep your email, name and
        state until 30 days after pickup ends, and don&apos;t keep your date of birth.{" "}
        <TextLink to="/#privacy">Privacy</TextLink>
      </p>
    </Form>
  );
}
