/**
 * Where the emailed link lands. Confirming takes a button press (a POST), so mail scanners that open links can't
 * confirm an entry for someone.
 */
import { data, Form, useNavigation, useSearchParams } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { getApp } from "~/lib/app-context.server";
import { confirmEntry } from "~/lib/entries.server";
import { formText } from "~/lib/forms";
import { getDrawingBySlug } from "~/lib/public-drawing.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/d.$slug.confirm";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Confirm your entry · ${site.name}` }, { name: "robots", content: "noindex" }];
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const row = await getDrawingBySlug(getApp(context).db, params.slug);
  return { slug: row.slug, productName: row.productName, shopName: row.sponsorName };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const app = getApp(context);
  const row = await getDrawingBySlug(app.db, params.slug);
  const result = await confirmEntry(app, row, formText(await request.formData(), "token"));
  return result.ok ? result : data(result, { status: 400 });
}

export default function ConfirmEntry({ loaderData, actionData }: Route.ComponentProps) {
  const [params] = useSearchParams();
  const navigation = useNavigation();
  const submitting = navigation.state !== "idle";
  const back = <TextLink to={`/d/${loaderData.slug}`}>Back to the drawing</TextLink>;
  return (
    <div className="flex max-w-xl flex-col gap-6 py-10 sm:py-14">
      <h1 className="text-3xl font-semibold tracking-tight">Confirm your entry</h1>
      <p className="text-muted-foreground">
        {loaderData.productName}, release drawing at {loaderData.shopName}.
      </p>
      {actionData?.ok ? (
        <>
          <FormAlert tone="success" title={actionData.already ? "You're already entered" : "You're entered"}>
            Your entry number is <span className="font-mono break-all">{actionData.entryId}</span>. Keep it: the results
            page lists every entry number in draw order. Winners also get an email.
          </FormAlert>
          <p>{back}</p>
        </>
      ) : (
        <Form method="post" className="flex flex-col gap-4">
          {actionData && !actionData.ok ? (
            <FormAlert tone="error" title="Couldn't confirm">
              {actionData.error}
            </FormAlert>
          ) : null}
          <input type="hidden" name="token" value={params.get("token") ?? ""} />
          <p className="font-medium">Press the button to finish. Your entry counts only after you press it.</p>
          <Button type="submit" size="lg" className="self-start" disabled={submitting}>
            {submitting ? "Confirming…" : "Confirm my entry"}
          </Button>
          <p className="text-sm text-muted-foreground">{back}</p>
        </Form>
      )}
    </div>
  );
}
