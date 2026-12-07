/** The printable counter sign: shop only, its own drawings only, with a QR code drawn in-app for the public page. */
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { shop } from "~/db/schema";
import { DAY_MS } from "~/lib/drawings";
import { createDrawing } from "~/lib/drawings.server";
import { qrPath } from "~/lib/qr";
import { normalizeExcluded } from "~/lib/states";
import * as sign from "~/routes/shop.drawings.$id.sign";

import { APP_URL, createAppContext, createShopAccount, get, routeArgs } from "./helpers";

async function drawingFor(email: string) {
  const owner = await createShopAccount(email);
  const { app } = createAppContext();
  const row = (await app.db.select().from(shop).where(eq(shop.id, owner.id)).get())!;
  const now = Date.now();
  const created = await createDrawing(app.db, row, {
    productName: "Booster box",
    quantity: 2,
    opensAt: new Date(now + DAY_MS),
    closesAt: new Date(now + 3 * DAY_MS),
    pickupStartsAt: new Date(now + 4 * DAY_MS),
    pickupEndsAt: new Date(now + 6 * DAY_MS),
    excludedStates: normalizeExcluded(["CA"]),
  });
  return { owner, created };
}

describe("counter sign", () => {
  it("shows the product, the public link as a QR code, and who can't enter", async () => {
    const { owner, created } = await drawingFor("sign@shop.test");
    const { context } = createAppContext();
    const page = await sign.loader(
      routeArgs(get(`/shop/drawings/${created.id}/sign`, owner.cookie), context, { id: created.id }),
    );
    expect(page).toMatchObject({
      productName: "Booster box",
      shopName: "Corner Cards",
      publicUrl: `${APP_URL}/d/${created.slug}`,
      shownUrl: `localhost:5173/d/${created.slug}`,
    });
    expect(page.excludedStates).toBe("California, Florida, New York, Rhode Island");
    expect(page.qr).toEqual(qrPath(page.publicUrl));
  });

  it("is another shop's 404", async () => {
    const { created } = await drawingFor("mine@shop.test");
    const other = await createShopAccount("other@shop.test");
    const { context } = createAppContext();
    await expect(
      sign.loader(routeArgs(get(`/shop/drawings/${created.id}/sign`, other.cookie), context, { id: created.id })),
    ).rejects.toMatchObject({ init: { status: 404 } });
  });
});

describe("qrPath", () => {
  it("draws a QR code with its finder patterns inside a 4-module quiet zone", () => {
    const { size, path } = qrPath("https://counterlot.autoshed.app/d/abcdefghij");
    // A QR code is 17 + 4 × version modules wide, plus the 4-module quiet zone on each side.
    expect((size - 8 - 17) % 4).toBe(0);
    const dark = new Set(
      path
        .split("z")
        .filter(Boolean)
        .map((square) => square.replace(/h1v1h-1$/, "")),
    );
    // The top-left finder: a dark 7×7 ring at (4,4), light just inside it, dark 3×3 center.
    expect(dark.has("M4 4")).toBe(true);
    expect(dark.has("M10 10")).toBe(true);
    expect(dark.has("M5 5")).toBe(false);
    expect(dark.has("M7 7")).toBe(true);
    // Nothing in the quiet zone.
    expect([...dark].some((square) => /^M[0-3] |^M\d+ [0-3]$/.test(square))).toBe(false);
  });
});
