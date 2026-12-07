/** GET /shop/drawings/:id/results.csv: every counted entry in draw order, with contact details, for the shop only. */
import { getApp } from "~/lib/app-context.server";
import { resultRows, resultsCsv } from "~/lib/drawings.server";
import { getOwnDrawing, requireShop } from "~/lib/shop.server";

import type { Route } from "./+types/shop.drawings.$id.results-csv";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { shop: owner } = await requireShop(request, context);
  const row = await getOwnDrawing(context, owner.id, params.id);
  return new Response(resultsCsv(await resultRows(getApp(context).db, row)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="drawing-${row.slug}-results.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
