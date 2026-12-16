/**
 * The home page: what Counterlot does for a shop, the price, and a form where shops request access (stored in the
 * waitlist table; Zach invites shops with `npm run shop:create`). The privacy section promises what the code stores:
 * change them together.
 */
import { data, Form, useNavigation } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { Turnstile } from "~/components/turnstile";
import { WhoRunsThis } from "~/components/who-runs-this";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { getApp } from "~/lib/app-context.server";
import { site } from "~/lib/site";
import { trafficSource } from "~/lib/traffic";
import { AGE_REFUSAL_HOURS, RETENTION_DAYS } from "~/lib/drawings";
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
    body: "Say how many you have and when entries close, then post one link. Customers enter free, one entry per confirmed email address, and we publish the official rules for you.",
  },
  {
    title: "Entries close",
    body: "The draw runs by itself when entries close, or when you press Draw. Winners are picked at random, in a way that you and your customers can check on the results page. Everyone else learns their place on the backup list.",
  },
  {
    title: "Winners get a pickup code",
    body: "They show the code and a photo ID at your counter, then buy at your normal price. A win nobody picks up goes to the next alternate.",
  },
];

export default function Home({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <div className="flex flex-col gap-12 py-10 sm:py-16">
      <section className="flex flex-col items-start gap-5" aria-labelledby="home-heading">
        <Badge variant="secondary">For independent card and hobby shops</Badge>
        <h1 id="home-heading" className="max-w-2xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Sell your next hot release by fair drawing: one entry per confirmed email address, pickup at your counter.
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          For trading card releases where you have far more buyers than stock. Free to enter, pay only at your counter.
        </p>
        <Button asChild size="lg">
          <a href="#request-access">Run your next release drawing free</a>
        </Button>
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="steps-heading">
        <h2 id="steps-heading" className="text-xl font-semibold">
          How it works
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
          Price
        </h2>
        <p className="text-2xl font-semibold">Free during early access</p>
        <p className="max-w-xl text-muted-foreground">
          Shops pay nothing while we build this with them. Customers never pay to enter.
        </p>
      </section>

      <section
        id="request-access"
        className="flex max-w-xl scroll-mt-4 flex-col gap-5"
        aria-labelledby="request-access-heading"
      >
        <h2 id="request-access-heading" className="text-xl font-semibold">
          Request access for your shop
        </h2>
        <p className="text-muted-foreground">
          {site.name} is invite-only while we start with a few shops. Leave your shop email and we&apos;ll set up your
          account and your free drawing with you.
        </p>
        {actionData?.joined ? (
          <FormAlert tone="success" title="Thanks, we have your request">
            We&apos;ll email you to set up your shop.
          </FormAlert>
        ) : (
          <WaitlistForm loaderData={loaderData} actionData={actionData} />
        )}
        <WhoRunsThis />
      </section>

      <section id="privacy" className="flex max-w-xl scroll-mt-4 flex-col gap-3" aria-labelledby="privacy-heading">
        <h2 id="privacy-heading" className="text-xl font-semibold">
          Privacy
        </h2>
        <div className="flex flex-col gap-3 text-sm text-muted-foreground">
          <p>
            <strong className="font-semibold text-foreground">Shops asking for access:</strong> we store your shop
            email, your shop name and city if you add them, the date, and whether you came from an ad, a note from us or
            somewhere else, to set up your shop and email you about {site.name}. If we decide not to build it, or shut
            it down, we delete the list.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Shops with an account:</strong> your sign-in email, your
            shop&apos;s name, address, contact email and time zone, and your drawings. Each drawing&apos;s official
            rules show the shop&apos;s name, address and contact email.
          </p>
          <p>
            <strong className="font-semibold text-foreground">People who enter a drawing:</strong> we store your email
            address, name and state, and when you confirmed, to run the drawing and the pickup. The shop running the
            drawing sees them for that purpose only. We ask your date of birth to check your age but don&apos;t store
            it, and if you&apos;re under 13 we store nothing at all. {RETENTION_DAYS} days after the drawing&apos;s
            pickup ends, we delete your email, name and state. What stays is the draw record: a random entry number,
            whether it won and was picked up, and the counts. The shop&apos;s download of the results lists entry
            numbers with names and emails, and the shop agrees to delete it within {RETENTION_DAYS} days after pickup
            ends: once it has, the number can&apos;t be traced back to you.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Never:</strong> we don&apos;t sell your details or share
            them with anyone but the shop running your drawing, send marketing, or take any payment.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Also:</strong> we count home page views by day and source,
            without cookies. If the age check turns you away, your browser gets a cookie for that drawing that says only
            that, and the form refuses that browser for {AGE_REFUSAL_HOURS} hours; it holds no date of birth or anything
            you typed, and we keep no copy. To stop spam, we keep scrambled forms of your network address (and, for
            entries, your email address) when you use a form, and delete them after a day. Cloudflare hosts this site
            and runs the spam check, and Resend delivers our emails. Shops who sign in get a sign-in cookie.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Deletion:</strong> email{" "}
            <a className="font-medium text-primary underline underline-offset-4" href={`mailto:${PRIVACY_EMAIL}`}>
              {PRIVACY_EMAIL}
            </a>{" "}
            from the address you used to see or delete what we hold.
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
        <FormAlert tone="error" title="Couldn't send your request yet">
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
      </FieldGroup>
      {loaderData.turnstileSiteKey ? <Turnstile siteKey={loaderData.turnstileSiteKey} attempt={actionData} /> : null}
      <Button type="submit" size="lg" className="self-start" disabled={submitting}>
        {submitting ? "Sending…" : "Request access"}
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
