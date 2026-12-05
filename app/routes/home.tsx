/** The landing page that tests demand: what the product will do, what it will cost, and a waitlist. */
import { data, Form, useNavigation } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { Turnstile } from "~/components/turnstile";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { getApp } from "~/lib/app-context.server";
import { site } from "~/lib/site";
import { trafficSource } from "~/lib/traffic";
import { HONEYPOT_FIELD, PRIVACY_EMAIL, WAITLIST_LIMITS } from "~/lib/waitlist";
import { joinWaitlist } from "~/lib/waitlist.server";

import type { Route } from "./+types/home";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `Fair drawings for card shops · ${site.name}` },
    { name: "description", content: site.description },
    // Only the launched site belongs in search results.
    ...(loaderData?.indexable ? [] : [{ name: "robots", content: "noindex" }]),
  ];
}

export function loader({ request, context }: Route.LoaderArgs) {
  const { config } = getApp(context);
  return {
    source: trafficSource(new URL(request.url).searchParams.get("utm_source")),
    turnstileSiteKey: config.turnstile?.siteKey ?? null,
    indexable: config.appEnv === "production",
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const result = await joinWaitlist(getApp(context), request, await request.formData());
  return result.joined ? result : data(result, { status: result.status });
}

const STEPS = [
  {
    title: "Share a link",
    body: "Say how many you have and when entries close, then post one link. Customers enter free, one entry per verified person.",
  },
  {
    title: "Entries close",
    body: "Winners are drawn at random, in a way that you and your customers can check.",
  },
  {
    title: "Winners get a pickup code",
    body: "They show the code at your counter, then buy and take home their item there.",
  },
];

export default function Home({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <div className="flex flex-col gap-12 py-10 sm:py-16">
      <section className="flex flex-col items-start gap-5" aria-labelledby="home-heading">
        <Badge variant="secondary">For independent card and hobby shops</Badge>
        <h1 id="home-heading" className="max-w-2xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Sell your next hot release by fair drawing: one entry per person, pickup at your counter.
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          For trading card releases where you have far more buyers than stock. Free to enter, pay only at your counter.
        </p>
        <p className="max-w-xl rounded-lg border border-border bg-card p-4">
          <strong className="font-semibold">{site.name} isn&apos;t built yet.</strong> This is a waitlist, so we can
          find out whether shops want it.
        </p>
        <Button asChild size="lg" variant="outline">
          <a href="#waitlist">Go to the waitlist</a>
        </Button>
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="steps-heading">
        <h2 id="steps-heading" className="text-xl font-semibold">
          How it will work
        </h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title}>
              <Card className="h-full">
                <CardHeader>
                  <CardTitle>
                    <h3 className="text-base font-semibold">
                      {index + 1}. {step.title}
                    </h3>
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-muted-foreground">{step.body}</CardContent>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="price-heading">
        <h2 id="price-heading" className="text-xl font-semibold">
          Planned price
        </h2>
        <p className="text-2xl font-semibold">$19 a month for your shop</p>
        <p className="max-w-xl text-muted-foreground">
          Your first drawing is free. Customers never pay to enter, and there is nothing to pay today.
        </p>
      </section>

      <section id="waitlist" className="flex max-w-xl scroll-mt-4 flex-col gap-5" aria-labelledby="waitlist-heading">
        <h2 id="waitlist-heading" className="text-xl font-semibold">
          Join the waitlist
        </h2>
        {actionData?.joined ? (
          <FormAlert tone="success" title="You're on the waitlist">
            We&apos;ll email you if we build {site.name}.
          </FormAlert>
        ) : (
          <WaitlistForm loaderData={loaderData} actionData={actionData} />
        )}
      </section>

      <section id="privacy" className="flex max-w-xl scroll-mt-4 flex-col gap-3" aria-labelledby="privacy-heading">
        <h2 id="privacy-heading" className="text-xl font-semibold">
          Privacy
        </h2>
        <div className="flex flex-col gap-3 text-sm text-muted-foreground">
          <p>
            <strong className="font-semibold text-foreground">What we store:</strong> your shop email, anything else you
            type into the form, the date, and whether you came from an ad, a note from us or somewhere else.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Why:</strong> to decide whether to build {site.name}, and
            to email you about it. We don&apos;t sell or share your details. If we decide not to build it, we delete the
            list.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Also:</strong> we count page views by day and source,
            without cookies. To stop spam, we keep a scrambled form of your network address when you use the form, and
            delete it at the next visit to this site after a day. Cloudflare hosts this site and runs the spam check.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Deletion:</strong> email{" "}
            <a className="font-medium text-primary underline underline-offset-4" href={`mailto:${PRIVACY_EMAIL}`}>
              {PRIVACY_EMAIL}
            </a>{" "}
            from the address you signed up with to see or delete what we hold.
          </p>
        </div>
      </section>
    </div>
  );
}

function WaitlistForm({ loaderData, actionData }: Pick<Route.ComponentProps, "loaderData" | "actionData">) {
  const navigation = useNavigation();
  const submitting = navigation.state !== "idle" && navigation.formMethod === "POST";
  const failed = actionData && !actionData.joined ? actionData : null;
  return (
    <Form method="post" preventScrollReset className="flex flex-col gap-6">
      {failed ? (
        <FormAlert tone="error" title="Couldn't add you yet">
          {failed.error}
        </FormAlert>
      ) : null}
      <input type="hidden" name="utmSource" value={loaderData.source} />
      {/* Honeypot: off screen, out of the tab order and hidden from screen readers. */}
      <div className="absolute -left-[10000px]" aria-hidden="true">
        <label htmlFor={HONEYPOT_FIELD}>Leave this empty</label>
        <input id={HONEYPOT_FIELD} name={HONEYPOT_FIELD} type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="email">Shop email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            spellCheck={false}
            maxLength={WAITLIST_LIMITS.email}
            defaultValue={failed?.values.email}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="shopName">Shop name (optional)</FieldLabel>
          <Input
            id="shopName"
            name="shopName"
            autoComplete="organization"
            maxLength={WAITLIST_LIMITS.shopName}
            defaultValue={failed?.values.shopName}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="city">City (optional)</FieldLabel>
          <Input
            id="city"
            name="city"
            autoComplete="address-level2"
            maxLength={WAITLIST_LIMITS.city}
            defaultValue={failed?.values.city}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="lastRelease">How did you sell your last hot release? (optional)</FieldLabel>
          <textarea
            id="lastRelease"
            name="lastRelease"
            rows={4}
            maxLength={WAITLIST_LIMITS.lastRelease}
            defaultValue={failed?.values.lastRelease}
            aria-describedby="lastRelease-hint"
            className="w-full rounded-md border border-input bg-transparent px-2.5 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring md:text-sm dark:bg-input/30"
          />
          <FieldDescription id="lastRelease-hint">A line, a raffle, a limit per person, anything.</FieldDescription>
        </Field>
      </FieldGroup>
      {loaderData.turnstileSiteKey ? <Turnstile siteKey={loaderData.turnstileSiteKey} attempt={actionData} /> : null}
      <Button type="submit" size="lg" className="self-start" disabled={submitting}>
        {submitting ? "Joining…" : "Join the waitlist"}
      </Button>
      <p className="text-sm text-muted-foreground">
        See{" "}
        <a className="font-medium text-primary underline underline-offset-4" href="#privacy">
          what we store and why
        </a>
        .
      </p>
    </Form>
  );
}
