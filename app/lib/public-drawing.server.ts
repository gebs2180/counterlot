/**
 * What the public pages (/d/<slug>...) may show of a drawing. The seed stays secret until the draw: this is the only
 * place that turns a drawing row into page data for visitors.
 */
import { eq } from "drizzle-orm";
import { data } from "react-router";

import type { Database } from "../db/client.server";
import { drawing } from "../db/schema";
import { drawingPhase } from "./drawings";
import type { Drawing } from "./shop.server";
import { parseExcluded, stateNames } from "./states";
import { formatInZone } from "./zoned-time";

export async function getDrawingBySlug(db: Database, slug: string | undefined): Promise<Drawing> {
  const row = slug ? await db.select().from(drawing).where(eq(drawing.slug, slug)).get() : undefined;
  if (!row) throw data(null, { status: 404 });
  return row;
}

export function publicDrawing(row: Drawing, now = Date.now()) {
  return {
    slug: row.slug,
    productName: row.productName,
    quantity: row.quantity,
    opensAt: row.opensAt.getTime(),
    closesAt: row.closesAt.getTime(),
    pickupStartsAt: row.pickupStartsAt.getTime(),
    pickupEndsAt: row.pickupEndsAt.getTime(),
    excludedStates: parseExcluded(row.excludedStates),
    sponsorName: row.sponsorName,
    sponsorAddress: row.sponsorAddress,
    sponsorEmail: row.sponsorEmail,
    timeZone: row.timeZone,
    seedHash: row.seedHash,
    rulesVersion: row.rulesVersion,
    phase: drawingPhase(row, now),
    /** Only after the draw. */
    seed: row.drawnAt ? row.seed : null,
    drawnAt: row.drawnAt?.getTime() ?? null,
    entryCount: row.entryCount,
  };
}

export type PublicDrawing = ReturnType<typeof publicDrawing>;

/**
 * Dates as text in the shop's time zone, formatted on the server: the browser's Intl data can differ, and the page
 * must hydrate with the same text.
 */
export function drawingText(row: Drawing) {
  const when = (date: Date) => formatInZone(date, row.timeZone);
  return {
    opensAt: when(row.opensAt),
    closesAt: when(row.closesAt),
    pickupStartsAt: when(row.pickupStartsAt),
    pickupEndsAt: when(row.pickupEndsAt),
    drawnAt: row.drawnAt ? when(row.drawnAt) : null,
    excludedStates: stateNames(parseExcluded(row.excludedStates)),
  };
}
