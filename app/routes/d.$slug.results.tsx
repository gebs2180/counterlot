/**
 * The public draw record: the hash, the seed, the entry count, the method and every entry number in the order stored
 * at the draw. No names or addresses. The "Check this draw" button reruns the shuffle in the visitor's own browser
 * and compares it with that stored order.
 */
import { useState } from "react";

import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { getApp } from "~/lib/app-context.server";
import { checkDraw, DRAW_METHOD } from "~/lib/draw";
import { drawResult } from "~/lib/drawings.server";
import { drawingText, getDrawingBySlug, publicDrawing } from "~/lib/public-drawing.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/d.$slug.results";

export function meta({ loaderData }: Route.MetaArgs) {
  const name = loaderData?.drawing.productName ?? "Drawing";
  return [{ title: `Results: ${name} · ${site.name}` }, { name: "robots", content: "noindex" }];
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const { db } = getApp(context);
  const row = await getDrawingBySlug(db, params.slug);
  const drawn = row.drawnAt ? await drawResult(db, row) : null;
  // The ids to shuffle, in id order: the same set as the stored order, sent separately so the check doesn't feed the
  // published order back into the shuffle.
  const result = drawn ? { ...drawn, entryIds: [...drawn.order].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) } : null;
  return { drawing: publicDrawing(row), text: drawingText(row), result };
}

type CheckState = "idle" | "checking" | { ok: boolean; message: string };

export default function Results({ loaderData }: Route.ComponentProps) {
  const { drawing, text, result } = loaderData;
  const [check, setCheck] = useState<CheckState>("idle");

  async function runCheck() {
    if (!result || !drawing.seed) return;
    setCheck("checking");
    const outcome = await checkDraw({
      seedHash: drawing.seedHash,
      seed: drawing.seed,
      entryIds: result.entryIds,
      publishedOrder: result.order,
      entryCount: drawing.entryCount,
    });
    setCheck(
      outcome.ok
        ? {
            ok: true,
            message: `Checked in your browser: the seed matches the hash published first, and shuffling these ${result.order.length} entry numbers with it gives exactly the order recorded at the draw, shown below.`,
          }
        : { ok: false, message: outcome.problem },
    );
  }

  return (
    <div className="flex max-w-3xl flex-col gap-8 py-10 sm:py-14">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-balance">
          Results: {drawing.productName} at {drawing.sponsorName}
        </h1>
        <p className="text-sm text-muted-foreground">
          <TextLink to={`/d/${drawing.slug}`}>Back to the drawing</TextLink> ·{" "}
          <TextLink to={`/d/${drawing.slug}/rules`}>Official rules</TextLink>
        </p>
      </header>

      <section aria-labelledby="record-heading" className="flex flex-col gap-3">
        <h2 id="record-heading" className="text-xl font-semibold">
          Draw record
        </h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-[12rem_1fr]">
          <dt className="font-medium">Hash (published first)</dt>
          <dd className="font-mono text-xs break-all">{drawing.seedHash}</dd>
          <dt className="font-medium">Seed</dt>
          <dd className="font-mono text-xs break-all">{drawing.seed ?? "Secret until the draw."}</dd>
          <dt className="font-medium">Drawn</dt>
          <dd>{text.drawnAt ?? `Not yet. Entries close ${text.closesAt}.`}</dd>
          <dt className="font-medium">Confirmed entries</dt>
          <dd>{result ? result.order.length : "Counted at the draw."}</dd>
          <dt className="font-medium">Winners</dt>
          <dd>{result ? result.winners : drawing.quantity}</dd>
        </dl>
        {result && !result.recorded ? (
          <p className="text-sm text-muted-foreground">
            This drawing was drawn before Counterlot stored the draw order, so the order below is recomputed from the
            seed and there is no stored record to check it against.
          </p>
        ) : null}
        {result?.recorded ? (
          <div className="flex flex-col items-start gap-2">
            <Button type="button" variant="outline" onClick={() => void runCheck()} disabled={check === "checking"}>
              {check === "checking" ? "Checking…" : "Check this draw"}
            </Button>
            <p role="status" className="text-sm">
              {typeof check === "object" ? (check.ok ? "✓ " : "✗ ") + check.message : null}
            </p>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="method-heading" className="flex flex-col gap-3">
        <h2 id="method-heading" className="text-xl font-semibold">
          How the draw works
        </h2>
        <ol className="flex list-decimal flex-col gap-2 pl-6 text-sm">
          {DRAW_METHOD.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="text-sm text-muted-foreground">
          To check the hash yourself, compute SHA-256 of the seed text (64 characters, no line break), for example{" "}
          <code className="rounded bg-muted px-1">printf %s SEED | sha256sum</code>. The source code is public on GitHub
          (gebs2180/counterlot, app/lib/draw.ts).
        </p>
      </section>

      {result ? (
        <section aria-labelledby="order-heading" className="flex flex-col gap-3">
          <h2 id="order-heading" className="text-xl font-semibold">
            Every entry, in draw order
          </h2>
          <p className="text-sm text-muted-foreground">
            The first {result.winners} won. The rest are alternates, in order, in case a win isn&apos;t picked up.
          </p>
          {result.order.length === 0 ? (
            <p>There were no confirmed entries.</p>
          ) : (
            <ol className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card text-sm">
              {result.order.map((entryId, index) => (
                <li key={entryId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                  <span className="w-12 tabular-nums">{index + 1}.</span>
                  <span className="font-mono text-xs break-all">{entryId}</span>
                  <span className="ml-auto font-medium">{index < result.winners ? "Winner" : "Alternate"}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}
    </div>
  );
}
