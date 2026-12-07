/**
 * One of the shop's drawings: change it before it opens, draw it after it closes, then follow winners and release
 * wins nobody picked up. Shop accounts only, and only the shop's own drawing (getOwnDrawing).
 */
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import { DrawingForm } from "~/components/drawing-form";
import { FormAlert } from "~/components/form-alert";
import { TextLink } from "~/components/text-link";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { getApp } from "~/lib/app-context.server";
import {
  AUTOMATIC_RULES_VERSION,
  drawingPhase,
  PHASE_LABEL,
  RELEASE_DAYS_AFTER_PICKUP,
  releaseClosesAt,
  RETENTION_DAYS,
} from "~/lib/drawings";
import {
  deleteDrawing,
  entryCounts,
  formValues,
  parseDrawing,
  pickupSecrets,
  releaseWin,
  resultRows,
  runDraw,
  sendPickupEmails,
  updateDrawing,
} from "~/lib/drawings.server";
import { createMailer } from "~/lib/email.server";
import { formText } from "~/lib/forms";
import { drawingText } from "~/lib/public-drawing.server";
import { getOwnDrawing, requireSameOrigin, requireShop } from "~/lib/shop.server";
import { site } from "~/lib/site";
import { parseExcluded } from "~/lib/states";
import { formatInZone, toLocalInput } from "~/lib/zoned-time";

import type { Route } from "./+types/shop.drawings.$id";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `${loaderData?.drawing.productName ?? "Drawing"} · ${site.name}` },
    { name: "robots", content: "noindex" },
  ];
}

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { shop: owner } = await requireShop(request, context);
  const row = await getOwnDrawing(context, owner.id, params.id);
  const { db, config } = getApp(context);
  const now = Date.now();
  const phase = drawingPhase(row, now);
  const rows = await resultRows(db, row);
  const releaseOpen = now <= releaseClosesAt(row).getTime();
  const when = (date: Date | null) => (date ? formatInZone(date, row.timeZone) : null);
  const local = (date: Date) => toLocalInput(date, row.timeZone);
  return {
    drawing: {
      id: row.id,
      slug: row.slug,
      productName: row.productName,
      quantity: row.quantity,
      timeZone: row.timeZone,
      purged: row.purgedAt !== null,
      entryCount: row.entryCount,
      // Drawn by the 5-minute cron at close unless the shop draws first (app/lib/jobs.server.ts).
      drawsItself: row.rulesVersion >= AUTOMATIC_RULES_VERSION,
      releaseOpen,
      releaseClosesAt: formatInZone(releaseClosesAt(row), row.timeZone),
    },
    publicUrl: `${config.appUrl}/d/${row.slug}`,
    phase,
    text: drawingText(row),
    counts: await entryCounts(db, row.id),
    formDefaults: {
      productName: row.productName,
      quantity: String(row.quantity),
      opensAt: local(row.opensAt),
      closesAt: local(row.closesAt),
      pickupStartsAt: local(row.pickupStartsAt),
      pickupEndsAt: local(row.pickupEndsAt),
      excludedStates: parseExcluded(row.excludedStates),
    },
    // Winners, and alternates once offered a released win. Everyone else is in the CSV.
    winners: rows
      .filter((r) => r.winStatus !== null)
      .map((r) => ({
        position: r.position,
        entryId: r.entryId,
        name: r.name,
        status: r.winStatus,
        deadline: when(r.pickupDeadline),
        emailed: r.notifiedAt !== null,
        sameName: r.sameName,
        canRelease:
          releaseOpen && r.winStatus === "won" && r.pickupDeadline !== null && r.pickupDeadline.getTime() <= now,
      })),
  };
}

type ActionResult = { intent: string; error: string | null; notice?: string; values?: ReturnType<typeof formValues> };

export async function action({ request, params, context }: Route.ActionArgs) {
  const { shop: owner } = await requireShop(request, context);
  requireSameOrigin(request, context);
  const row = await getOwnDrawing(context, owner.id, params.id);
  const app = getApp(context);
  const mail = {
    db: app.db,
    secrets: pickupSecrets(app.config),
    appUrl: app.config.appUrl,
    mailer: createMailer(app.config, site.name),
  };
  const form = await request.formData();
  const intent = formText(form, "intent");
  const fail = (error: string, status = 400, extra: Partial<ActionResult> = {}) =>
    data<ActionResult>({ intent, error, ...extra }, { status });
  const done = (notice: string): ActionResult => ({ intent, error: null, notice });

  switch (intent) {
    case "save": {
      const values = formValues(form);
      const parsed = parseDrawing(values, owner.timeZone);
      if (!parsed.ok) return fail(parsed.error, 400, { values });
      if (!(await updateDrawing(app.db, owner, row, parsed.rules))) {
        return fail("Entries have opened, so the rules can't change any more.", 409);
      }
      return done("Saved.");
    }
    case "delete": {
      if (!(await deleteDrawing(app.db, owner, row)))
        return fail("Only a drawing that hasn't opened can be deleted.", 409);
      throw redirect("/shop");
    }
    case "draw": {
      const outcome = await runDraw(mail, row);
      if (!outcome.ok) return fail(outcome.error, 409);
      const notice = outcome.emailFailed
        ? `Drawn: ${outcome.winners} winners from ${outcome.entries} entries. Some pickup emails didn't go out: send them again below.`
        : `Drawn: ${outcome.winners} winners from ${outcome.entries} entries. Winners have their pickup codes.`;
      return done(notice);
    }
    case "send-emails": {
      if (!row.drawnAt || row.purgedAt) return fail("There's nobody to email.", 409);
      const sent = await sendPickupEmails(mail, row);
      if (sent.failed) return fail("The pickup emails didn't all go out. Try again in a few minutes.", 502);
      return done(`Sent ${sent.sent} pickup emails.`);
    }
    case "release": {
      const entryId = z.uuid().safeParse(formText(form, "entryId"));
      if (!entryId.success) return fail("Pick a winner to release.");
      const outcome = await releaseWin(mail, row, entryId.data);
      if (!outcome.ok) return fail(outcome.error, 409);
      const notice = outcome.offeredTo
        ? `Released. The next alternate has been offered it${outcome.emailFailed ? ", but the email didn't go out: send it again below" : " by email"}.`
        : "Released. There are no alternates left.";
      return done(notice);
    }
    default:
      return fail("Unknown action.");
  }
}

const STATUS_LABEL = { won: "Waiting for pickup", picked_up: "Picked up", released: "Released" } as const;

export default function ShopDrawing({ loaderData, actionData }: Route.ComponentProps) {
  const { drawing, phase, text, counts, winners, publicUrl } = loaderData;
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const message =
    actionData && actionData.intent !== "save" ? (
      actionData.error ? (
        <FormAlert tone="error" title="That didn't work">
          {actionData.error}
        </FormAlert>
      ) : (
        <FormAlert tone="success" title="Done">
          {actionData.notice}
        </FormAlert>
      )
    ) : null;

  return (
    <div className="flex flex-col gap-8 py-8 sm:py-12">
      <header className="flex flex-col gap-3">
        <p className="text-sm">
          <TextLink to="/shop">All drawings</TextLink>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold tracking-tight">{drawing.productName}</h1>
          <Badge variant="secondary">{PHASE_LABEL[phase]}</Badge>
        </div>
        <p className="text-sm break-all">
          Public page: <TextLink to={`/d/${drawing.slug}`}>{publicUrl}</TextLink>
        </p>
        <p className="text-sm">
          <TextLink to={`/shop/drawings/${drawing.id}/sign`}>Print a counter sign</TextLink> with a QR code for the
          public page.
        </p>
      </header>

      {message}

      <section aria-labelledby="summary-heading" className="flex flex-col gap-3">
        <h2 id="summary-heading" className="text-xl font-semibold">
          Summary
        </h2>
        <dl className="grid gap-2 text-sm sm:grid-cols-[12rem_1fr]">
          <dt className="font-medium">Available</dt>
          <dd>{drawing.quantity}</dd>
          <dt className="font-medium">Entries</dt>
          <dd>
            {text.opensAt} to {text.closesAt}
          </dd>
          <dt className="font-medium">Pickup</dt>
          <dd>
            {text.pickupStartsAt} to {text.pickupEndsAt}
          </dd>
          <dt className="font-medium">Excluded states</dt>
          <dd>{text.excludedStates}</dd>
          <dt className="font-medium">Confirmed entries</dt>
          <dd>
            {drawing.entryCount ?? counts.confirmed}
            {phase === "open" || phase === "scheduled" ? ` (and ${counts.unconfirmed} waiting for confirmation)` : null}
          </dd>
          {counts.sharingAName > 0 ? (
            <>
              <dt className="font-medium">Same name</dt>
              <dd>
                {counts.sharingAName} confirmed entries share a name with another entry. One person entering from
                several email addresses breaks the rules: check the photo ID at pickup, and see the CSV&apos;s
                &ldquo;entries_with_same_name&rdquo; column.
              </dd>
            </>
          ) : null}
        </dl>
        {drawing.purged ? (
          <p className="text-sm text-muted-foreground">Entrants&apos; personal data has been deleted, as promised.</p>
        ) : null}
      </section>

      {phase === "closed" && !drawing.purged ? (
        <section aria-labelledby="draw-heading" className="flex max-w-xl flex-col gap-3">
          <h2 id="draw-heading" className="text-xl font-semibold">
            Draw the winners
          </h2>
          <p className="text-sm text-muted-foreground">
            This picks {drawing.quantity} winners at random, publishes the seed and emails each winner a pickup code. It
            can only happen once.
            {drawing.drawsItself
              ? " If you don't press Draw, it runs by itself within 5 minutes of the close and we email you."
              : ""}
          </p>
          <Form
            method="post"
            onSubmit={(event) => {
              if (!window.confirm("Draw the winners now? This can't be undone.")) event.preventDefault();
            }}
          >
            <input type="hidden" name="intent" value="draw" />
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? "Drawing…" : "Draw"}
            </Button>
          </Form>
        </section>
      ) : null}

      {phase === "drawn" ? (
        <section aria-labelledby="winners-heading" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="winners-heading" className="text-xl font-semibold">
              Winners
            </h2>
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link to={`/shop/drawings/${drawing.id}/counter`}>Open the counter</Link>
              </Button>
              <Button asChild variant="outline">
                <a href={`/shop/drawings/${drawing.id}/results.csv`} download>
                  Download CSV
                </a>
              </Button>
              <Button asChild variant="outline">
                <Link to={`/d/${drawing.slug}/results`}>Public results</Link>
              </Button>
            </div>
          </div>
          {counts.waitingForEmail > 0 && !drawing.purged ? (
            <Form
              method="post"
              className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-4"
            >
              <p className="text-sm">
                {counts.waitingForEmail} winners haven&apos;t been emailed their pickup code yet.
              </p>
              <input type="hidden" name="intent" value="send-emails" />
              <Button type="submit" variant="outline" size="sm" disabled={busy}>
                Send pickup emails
              </Button>
            </Form>
          ) : null}
          {!drawing.purged && winners.some((winner) => winner.status === "won") ? (
            <p className="text-sm text-muted-foreground">
              {drawing.releaseOpen
                ? `You can release a win nobody picked up until ${drawing.releaseClosesAt}.`
                : `Wins can no longer be released: that ended ${RELEASE_DAYS_AFTER_PICKUP} days after pickup, so entrants' details can be deleted ${RETENTION_DAYS} days after pickup ends, as promised.`}
            </p>
          ) : null}
          {winners.length === 0 ? (
            <p className="text-muted-foreground">Nobody confirmed an entry, so there are no winners.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
              {winners.map((winner) => (
                <li key={winner.entryId} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <div className="flex flex-col gap-1">
                    <p className="font-semibold">
                      {winner.position}. {winner.name ?? "Deleted"}
                    </p>
                    <p className="text-muted-foreground">
                      {winner.status ? STATUS_LABEL[winner.status] : ""}
                      {winner.status === "won" && winner.deadline ? `, until ${winner.deadline}` : ""}
                      {winner.status === "won" && !winner.emailed ? " · not emailed yet" : ""}
                    </p>
                    {winner.sameName > 0 ? (
                      <p className="font-medium text-destructive">
                        Same name as {winner.sameName} other {winner.sameName === 1 ? "entry" : "entries"}: check
                        it&apos;s not one person entering twice.
                      </p>
                    ) : null}
                  </div>
                  {winner.canRelease && !drawing.purged ? (
                    <Form
                      method="post"
                      onSubmit={(event) => {
                        if (!window.confirm("Release this win and offer it to the next alternate?"))
                          event.preventDefault();
                      }}
                    >
                      <input type="hidden" name="intent" value="release" />
                      <input type="hidden" name="entryId" value={winner.entryId} />
                      <Button type="submit" variant="outline" size="sm" disabled={busy}>
                        Release to next alternate
                      </Button>
                    </Form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {phase === "scheduled" ? (
        <section aria-labelledby="edit-heading" className="flex flex-col gap-4">
          <h2 id="edit-heading" className="text-xl font-semibold">
            Change the drawing
          </h2>
          {actionData?.intent === "save" && !actionData.error ? <FormAlert tone="success" title="Saved" /> : null}
          <DrawingForm
            defaults={actionData?.intent === "save" && actionData.values ? actionData.values : loaderData.formDefaults}
            error={actionData?.intent === "save" ? actionData.error : null}
            timeZone={drawing.timeZone}
            submitLabel="Save changes"
          />
          <Form
            method="post"
            onSubmit={(event) => {
              if (!window.confirm("Delete this drawing for good?")) event.preventDefault();
            }}
          >
            <input type="hidden" name="intent" value="delete" />
            <Button type="submit" variant="destructive" disabled={busy}>
              Delete the drawing
            </Button>
          </Form>
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">
          Entries have opened, so the rules are fixed:{" "}
          <TextLink to={`/d/${drawing.slug}/rules`}>official rules</TextLink>.
        </p>
      )}
    </div>
  );
}
