/**
 * Shop accounts. Every loader AND action under /shop calls `requireShop`: signed in, with a shop profile (made by
 * `npm run shop:create`). Anyone else signed in is told the page doesn't exist. Every drawing query is scoped to the
 * shop through `getOwnDrawing`: ids in the URL are untrusted.
 */
import { and, eq } from "drizzle-orm";
import { data, type RouterContextProvider } from "react-router";

import type { Database } from "../db/client.server";
import { drawing, shop } from "../db/schema";
import { getApp } from "./app-context.server";
import { requireUser } from "./auth.server";

export type Shop = typeof shop.$inferSelect;
export type Drawing = typeof drawing.$inferSelect;

export async function findShopForUser(db: Database, userId: string): Promise<Shop | undefined> {
  return db.select().from(shop).where(eq(shop.userId, userId)).get();
}

export async function requireShop(request: Request, context: Readonly<RouterContextProvider>) {
  const session = await requireUser(request, context);
  const found = await findShopForUser(getApp(context).db, session.user.id);
  if (!found) throw data(null, { status: 404 });
  return { ...session, shop: found };
}

/**
 * Other apps on sibling subdomains are "same site", so the session cookie alone doesn't prove a form came from this
 * app. Every shop action checks the Origin header too.
 */
export function requireSameOrigin(request: Request, context: Readonly<RouterContextProvider>): void {
  if (request.headers.get("Origin") !== getApp(context).config.appUrl) {
    throw data({ error: "This form must be sent from this site." }, { status: 403 });
  }
}

/** The shop's own drawing with this id, or a 404 (also for another shop's drawing). */
export async function getOwnDrawing(
  context: Readonly<RouterContextProvider>,
  shopId: string,
  drawingId: string | undefined,
): Promise<Drawing> {
  const row = await getApp(context)
    .db.select()
    .from(drawing)
    .where(and(eq(drawing.id, drawingId ?? ""), eq(drawing.shopId, shopId)))
    .get();
  if (!row) throw data(null, { status: 404 });
  return row;
}
