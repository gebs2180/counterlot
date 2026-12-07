/**
 * A printable counter sign for one drawing: the product, the dates, "Free to enter, one entry per person and email" and a QR
 * code for the public entry page, laid out for letter paper. Shop accounts only, own drawings only. The QR code is
 * drawn here (app/lib/qr.ts); nothing goes to a QR service.
 */
import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { getApp } from "~/lib/app-context.server";
import { MIN_AGE } from "~/lib/drawings";
import { drawingText } from "~/lib/public-drawing.server";
import { qrPath } from "~/lib/qr";
import { getOwnDrawing, requireShop } from "~/lib/shop.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/shop.drawings.$id.sign";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `Counter sign: ${loaderData?.productName ?? "drawing"} · ${site.name}` },
    { name: "robots", content: "noindex" },
  ];
}

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { shop: owner } = await requireShop(request, context);
  const row = await getOwnDrawing(context, owner.id, params.id);
  const publicUrl = `${getApp(context).config.appUrl}/d/${row.slug}`;
  const text = drawingText(row);
  return {
    id: row.id,
    productName: row.productName,
    shopName: row.sponsorName,
    publicUrl,
    // The link as people would type it, without the scheme.
    shownUrl: publicUrl.replace(/^https?:\/\//, ""),
    opensAt: text.opensAt,
    closesAt: text.closesAt,
    pickupStartsAt: text.pickupStartsAt,
    pickupEndsAt: text.pickupEndsAt,
    excludedStates: text.excludedStates,
    qr: qrPath(publicUrl),
  };
}

export default function CounterSign({ loaderData }: Route.ComponentProps) {
  const sign = loaderData;
  return (
    <div className="flex flex-col gap-6 py-8 print:py-0">
      <div className="flex flex-wrap items-center gap-4 print:hidden">
        <TextLink to={`/shop/drawings/${sign.id}`}>Back to the drawing</TextLink>
        <Button type="button" onClick={() => window.print()}>
          Print the sign
        </Button>
        <p className="w-full text-sm text-muted-foreground">
          Prints on one letter-size page. Put it where people line up, or by the register.
        </p>
      </div>

      <article className="mx-auto flex w-full max-w-[7.5in] flex-col items-center gap-6 rounded-xl border border-border p-8 text-center print:rounded-none print:border-0 print:p-0">
        <p className="text-lg font-medium text-muted-foreground">Release drawing at {sign.shopName}</p>
        <h1 className="text-5xl leading-tight font-semibold tracking-tight text-balance">{sign.productName}</h1>
        <p className="text-3xl font-semibold">Free to enter, one entry per person and email</p>

        <svg
          role="img"
          aria-label={`QR code for ${sign.shownUrl}`}
          viewBox={`0 0 ${sign.qr.size} ${sign.qr.size}`}
          shapeRendering="crispEdges"
          className="size-[3.25in] max-w-full"
        >
          <rect width={sign.qr.size} height={sign.qr.size} fill="#ffffff" />
          <path d={sign.qr.path} fill="#1f1e1b" />
        </svg>
        <p className="text-xl">
          Scan to enter, or go to <span className="font-semibold break-all">{sign.shownUrl}</span>
        </p>

        <dl className="grid w-full max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-left text-lg">
          <dt className="font-semibold">Entries open</dt>
          <dd>{sign.opensAt}</dd>
          <dt className="font-semibold">Entries close</dt>
          <dd>{sign.closesAt}</dd>
          <dt className="font-semibold">Pickup</dt>
          <dd>
            {sign.pickupStartsAt} to {sign.pickupEndsAt}
          </dd>
        </dl>

        <p className="max-w-xl text-base text-muted-foreground">
          No purchase necessary. Winners buy one at the normal posted price, paid at pickup. Open to US residents{" "}
          {MIN_AGE} or older; not open to residents of {sign.excludedStates}. Official rules: {sign.shownUrl}
          /rules. Run by {site.name} for {sign.shopName}.
        </p>
      </article>
    </div>
  );
}
