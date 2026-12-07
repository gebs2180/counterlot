/**
 * Running drawings: saving the rules, the draw, pickup codes, releasing unclaimed wins and the pickup counter.
 * Callers have already checked that the drawing belongs to the signed-in shop (`getOwnDrawing`).
 */
import type { BatchItem } from "drizzle-orm/batch";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "../db/client.server";
import { drawing, entry, type WinStatus } from "../db/schema";
import { drawOrder, newSeed, sha256Hex } from "./draw";
import { pickupEmail } from "./drawing-emails";
import {
  ALTERNATE_PICKUP_DAYS,
  DAY_MS,
  DRAW_GRACE_MS,
  DRAWING_LIMITS,
  drawingPhase,
  normalizePickupCode,
  PICKUP_CODE_ALPHABET,
  RULES_VERSION,
  formatPickupCode,
  RELEASE_DAYS_AFTER_PICKUP,
  releaseClosesAt,
  RETENTION_DAYS,
} from "./drawings";
import type { AppConfig } from "./config.server";
import { BATCH_LIMIT, type Mailer } from "./email.server";
import { normalizeName } from "./email-identity";
import { log, serializeError } from "./log.server";
import type { Drawing, Shop } from "./shop.server";
import { normalizeExcluded } from "./states";
import { formatInZone, parseLocalTime } from "./zoned-time";

/** D1 allows 100 bound parameters per statement. */
export const PARAMS_PER_STATEMENT = 90;

export function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

/** Runs these writes as one D1 batch (one transaction). */
export async function runBatch(db: Database, queries: BatchItem<"sqlite">[]): Promise<void> {
  const [first, ...rest] = queries;
  if (first) await db.batch([first, ...rest]);
}

const encoder = new TextEncoder();

async function hmac(secret: string, text: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** The pickup-code version runDraw gives a drawing: codes from PICKUP_CODE_SECRET (drawing.pickupCodeVersion). */
export const PICKUP_CODE_VERSION = 2;

/** The secrets pickup codes come from: `current` is PICKUP_CODE_SECRET, `legacy` the old BETTER_AUTH_SECRET. */
export interface PickupSecrets {
  current: string;
  legacy: string;
}

export function pickupSecrets(config: Pick<AppConfig, "pickupCodeSecret" | "authSecret">): PickupSecrets {
  return { current: config.pickupCodeSecret, legacy: config.authSecret };
}

/**
 * The secret for this drawing's codes. Drawings drawn before PICKUP_CODE_SECRET existed (version 1) keep
 * BETTER_AUTH_SECRET, so the codes their winners already hold still match at the counter, and a code sent later to
 * one of their alternates comes from the same secret as the rest. Rotating BETTER_AUTH_SECRET voids only those.
 */
export function pickupSecretFor(secrets: PickupSecrets, row: Pick<Drawing, "pickupCodeVersion">): string {
  return row.pickupCodeVersion >= PICKUP_CODE_VERSION ? secrets.current : secrets.legacy;
}

/**
 * An entry's pickup code. Derived from the drawing's pickup secret (pickupSecretFor) and the entry id, so sending the email again gives the same
 * code. Bytes that would bias the choice of letter are skipped.
 */
export async function pickupCodeFor(secret: string, entryId: string): Promise<string> {
  const alphabet = PICKUP_CODE_ALPHABET;
  const limit = 256 - (256 % alphabet.length);
  let code = "";
  for (let round = 0; code.length < 8; round += 1) {
    for (const byte of await hmac(secret, `pickup-code:${entryId}:${round}`)) {
      if (byte < limit && code.length < 8) code += alphabet[byte % alphabet.length];
    }
  }
  return code;
}

/** What the database keeps of a pickup code: a keyed hash, so a copy of the database can't be used at the counter. */
export async function pickupCodeHash(secret: string, drawingId: string, code: string): Promise<string> {
  return toHex(await hmac(secret, `pickup-hash:${drawingId}:${normalizePickupCode(code)}`));
}

// ---------------------------------------------------------------- saving a drawing

const SLUG_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

export function newSlug(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => SLUG_ALPHABET[byte % 32]).join("");
}

export interface DrawingFormValues {
  productName: string;
  quantity: string;
  opensAt: string;
  closesAt: string;
  pickupStartsAt: string;
  pickupEndsAt: string;
  excludedStates: string[];
}

const DrawingInput = z.object({
  productName: z
    .string()
    .trim()
    .min(1, "Name the product, like “Booster box, new set”.")
    .max(DRAWING_LIMITS.productName, `Keep the product name under ${DRAWING_LIMITS.productName} characters.`),
  quantity: z.coerce
    .number<string>({ error: "Enter how many you have, as a number." })
    .int("Enter a whole number.")
    .min(1, "Enter at least 1.")
    .max(DRAWING_LIMITS.maxQuantity, `A drawing can have at most ${DRAWING_LIMITS.maxQuantity}.`),
});

export type DrawingRules = Pick<
  Drawing,
  "productName" | "quantity" | "opensAt" | "closesAt" | "pickupStartsAt" | "pickupEndsAt" | "excludedStates"
>;

export type ParsedDrawing = { ok: true; rules: DrawingRules } | { ok: false; error: string };

export function formValues(form: FormData): DrawingFormValues {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };
  return {
    productName: text("productName"),
    quantity: text("quantity"),
    opensAt: text("opensAt"),
    closesAt: text("closesAt"),
    pickupStartsAt: text("pickupStartsAt"),
    pickupEndsAt: text("pickupEndsAt"),
    excludedStates: form.getAll("excludedStates").filter((value): value is string => typeof value === "string"),
  };
}

/** Checks the form a shop sends. Times are wall-clock times in the shop's time zone. */
export function parseDrawing(values: DrawingFormValues, timeZone: string, now = Date.now()): ParsedDrawing {
  const parsed = DrawingInput.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." };
  const times = {
    opensAt: parseLocalTime(values.opensAt, timeZone),
    closesAt: parseLocalTime(values.closesAt, timeZone),
    pickupStartsAt: parseLocalTime(values.pickupStartsAt, timeZone),
    pickupEndsAt: parseLocalTime(values.pickupEndsAt, timeZone),
  };
  const { opensAt, closesAt, pickupStartsAt, pickupEndsAt } = times;
  if (!opensAt || !closesAt || !pickupStartsAt || !pickupEndsAt) {
    return { ok: false, error: "Enter every date and time." };
  }
  if (closesAt.getTime() <= Math.max(opensAt.getTime(), now)) {
    return { ok: false, error: "Entries must close after they open, and in the future." };
  }
  if (closesAt.getTime() - opensAt.getTime() > DRAWING_LIMITS.maxOpenDays * DAY_MS) {
    return { ok: false, error: `Keep entries open for at most ${DRAWING_LIMITS.maxOpenDays} days.` };
  }
  if (pickupStartsAt < closesAt) return { ok: false, error: "Pickup can start only after entries close." };
  if (pickupEndsAt <= pickupStartsAt) return { ok: false, error: "Pickup must end after it starts." };
  if (pickupEndsAt.getTime() - pickupStartsAt.getTime() > DRAWING_LIMITS.maxPickupDays * DAY_MS) {
    return { ok: false, error: `Keep the pickup window to at most ${DRAWING_LIMITS.maxPickupDays} days.` };
  }
  return {
    ok: true,
    rules: {
      productName: parsed.data.productName,
      quantity: parsed.data.quantity,
      opensAt,
      closesAt,
      pickupStartsAt,
      pickupEndsAt,
      excludedStates: normalizeExcluded(values.excludedStates),
    },
  };
}

function sponsorFields(owner: Shop) {
  return {
    sponsorName: owner.name,
    sponsorAddress: `${owner.pickupAddress}, ${owner.city}, ${owner.state}`,
    sponsorEmail: owner.contactEmail,
    timeZone: owner.timeZone,
  };
}

/** Creates a drawing and commits to its seed: the hash is public from now on. */
export async function createDrawing(db: Database, owner: Shop, rules: DrawingRules): Promise<Drawing> {
  const seed = newSeed();
  const [row] = await db
    .insert(drawing)
    .values({
      ...rules,
      ...sponsorFields(owner),
      shopId: owner.id,
      slug: newSlug(),
      rulesVersion: RULES_VERSION,
      seed,
      seedHash: await sha256Hex(seed),
    })
    .returning();
  if (!row) throw new Error("Insert returned nothing");
  log.info("drawing.created", { drawingId: row.id });
  return row;
}

/** Changes the rules, only while the drawing hasn't opened. The seed and its public hash stay the same. */
export async function updateDrawing(
  db: Database,
  owner: Shop,
  current: Drawing,
  rules: DrawingRules,
  now = Date.now(),
): Promise<boolean> {
  const changed = await db
    .update(drawing)
    .set({ ...rules, ...sponsorFields(owner) })
    .where(
      and(
        eq(drawing.id, current.id),
        eq(drawing.shopId, owner.id),
        gt(drawing.opensAt, new Date(now)),
        isNull(drawing.drawnAt),
      ),
    )
    .returning({ id: drawing.id });
  return changed.length === 1;
}

export async function deleteDrawing(db: Database, owner: Shop, current: Drawing, now = Date.now()): Promise<boolean> {
  const deleted = await db
    .delete(drawing)
    .where(and(eq(drawing.id, current.id), eq(drawing.shopId, owner.id), gt(drawing.opensAt, new Date(now))))
    .returning({ id: drawing.id });
  return deleted.length === 1;
}

// ---------------------------------------------------------------- the draw

/** Ids of the entries that count: confirmed before entries closed. */
export async function confirmedEntryIds(db: Database, row: Drawing): Promise<string[]> {
  const rows = await db
    .select({ id: entry.id })
    .from(entry)
    .where(and(eq(entry.drawingId, row.id), isNotNull(entry.confirmedAt), lte(entry.confirmedAt, row.closesAt)))
    .orderBy(asc(entry.id));
  return rows.map(({ id }) => id);
}

export interface DrawResult {
  /** Every counted entry id, winners first, then alternates in order. */
  order: string[];
  winners: number;
  /**
   * True when `order` is the order stored at the draw. False only for a drawing drawn before positions were stored:
   * its order is recomputed from the seed, so checking it against itself would prove nothing.
   */
  recorded: boolean;
}

/** The draw order stored when the drawing was drawn (entry.drawPosition). Never recomputed for a recorded draw. */
export async function drawResult(db: Database, row: Drawing): Promise<DrawResult> {
  const stored = await db
    .select({ id: entry.id })
    .from(entry)
    .where(and(eq(entry.drawingId, row.id), isNotNull(entry.drawPosition)))
    .orderBy(asc(entry.drawPosition));
  if (stored.length === 0 && (row.entryCount ?? 0) > 0) {
    const order = await drawOrder(row.seed, await confirmedEntryIds(db, row));
    return { order, winners: Math.min(row.quantity, order.length), recorded: false };
  }
  const order = stored.map(({ id }) => id);
  return { order, winners: Math.min(row.quantity, order.length), recorded: true };
}

export type DrawOutcome =
  | {
      ok: true;
      entries: number;
      winners: number;
      emailed: number;
      emailFailed: boolean;
      /** Why the pickup emails failed, for the admin alert (app/lib/alerts.server.ts). */
      emailError?: unknown;
    }
  | { ok: false; error: string };

export interface MailContext {
  db: Database;
  secrets: PickupSecrets;
  appUrl: string;
  mailer: Mailer;
}

/** Each position write binds two parameters per entry (CASE and IN) and three more: keep under D1's 100. */
const POSITIONS_PER_STATEMENT = 45;

/**
 * Runs the draw once. A second click, or two at once, changes nothing.
 *
 * One D1 batch (one transaction) claims the drawing and stores every counted entry's position and the winners. The
 * claim succeeds only if nobody has drawn yet AND the number of counted entries is still the number this run
 * shuffled, so an entry confirmed while the draw ran can't leave a stored order that leaves it out. After the claim,
 * confirmEntry's own condition (not yet drawn) refuses any late confirmation.
 */
export async function runDraw(app: MailContext, row: Drawing, now = Date.now()): Promise<DrawOutcome> {
  const phase = drawingPhase(row, now);
  if (phase === "drawn") return { ok: false, error: "This drawing has already been drawn." };
  if (phase !== "closed") return { ok: false, error: "You can draw only after entries close." };
  if (row.purgedAt) return { ok: false, error: "This drawing's entries were deleted." };
  if (now < row.closesAt.getTime() + DRAW_GRACE_MS) {
    return { ok: false, error: "Entries closed less than a minute ago. Try again in a minute." };
  }

  const entryIds = await confirmedEntryIds(app.db, row);
  const order = await drawOrder(row.seed, entryIds);
  const winners = Math.min(row.quantity, order.length);
  const winnerIds = order.slice(0, winners);
  const runId = crypto.randomUUID();
  const ownRun = sql`(select ${drawing.drawRunId} from ${drawing} where ${drawing.id} = ${row.id}) = ${runId}`;
  const stillCounted = sql`(select count(*) from ${entry} where ${entry.drawingId} = ${row.id} and ${entry.confirmedAt} is not null and ${entry.confirmedAt} <= ${row.closesAt.getTime()}) = ${order.length}`;
  const positions = chunks(
    order.map((id, position) => ({ id, position })),
    POSITIONS_PER_STATEMENT,
  ).map((part) =>
    app.db
      .update(entry)
      .set({
        drawPosition: sql`case ${entry.id} ${sql.join(
          part.map(({ id, position }) => sql`when ${id} then ${sql.raw(String(position))}`),
          sql` `,
        )} end`,
      })
      .where(
        and(
          eq(entry.drawingId, row.id),
          inArray(
            entry.id,
            part.map(({ id }) => id),
          ),
          ownRun,
        ),
      ),
  );
  // The claim first; every later write runs only if this request made it.
  await app.db.batch([
    app.db
      .update(drawing)
      .set({
        drawnAt: new Date(now),
        drawRunId: runId,
        entryCount: order.length,
        pickupCodeVersion: PICKUP_CODE_VERSION,
      })
      .where(and(eq(drawing.id, row.id), isNull(drawing.drawnAt), stillCounted)),
    ...positions,
    ...chunks(winnerIds, PARAMS_PER_STATEMENT).map((ids) =>
      app.db
        .update(entry)
        .set({ winStatus: "won", pickupDeadline: row.pickupEndsAt })
        .where(and(eq(entry.drawingId, row.id), inArray(entry.id, ids), ownRun)),
    ),
  ]);
  const after = await app.db
    .select({ drawRunId: drawing.drawRunId, drawnAt: drawing.drawnAt })
    .from(drawing)
    .where(eq(drawing.id, row.id))
    .get();
  if (after?.drawRunId !== runId) {
    if (after?.drawnAt) return { ok: false, error: "This drawing has already been drawn." };
    log.warn("drawing.entries_changed", { drawingId: row.id });
    return { ok: false, error: "Entries changed while the draw ran. Try again in a minute." };
  }
  log.info("drawing.drawn", { drawingId: row.id, entries: order.length, winners });

  const sent = await sendPickupEmails(
    app,
    { ...row, drawnAt: new Date(now), pickupCodeVersion: PICKUP_CODE_VERSION },
    now,
  );
  return {
    ok: true,
    entries: order.length,
    winners,
    emailed: sent.sent,
    emailFailed: sent.failed,
    emailError: sent.error,
  };
}

/**
 * Emails a pickup code to every current winner who hasn't had one yet. Safe to run again after a failure: codes are
 * derived from the entry id, so a retry sends the same code.
 */
export async function sendPickupEmails(
  app: MailContext,
  row: Drawing,
  now = Date.now(),
): Promise<{ sent: number; failed: boolean; error?: unknown }> {
  const due = await app.db
    .select({ id: entry.id, email: entry.email, pickupDeadline: entry.pickupDeadline })
    .from(entry)
    .where(
      and(eq(entry.drawingId, row.id), eq(entry.winStatus, "won"), isNull(entry.notifiedAt), isNotNull(entry.email)),
    )
    .orderBy(asc(entry.id));
  const secret = pickupSecretFor(app.secrets, row);
  let sent = 0;
  for (const batch of chunks(due, BATCH_LIMIT)) {
    const prepared = await Promise.all(
      batch.map(async (winner) => {
        const code = await pickupCodeFor(secret, winner.id);
        return { ...winner, code, hash: await pickupCodeHash(secret, row.id, code) };
      }),
    );
    // Store the code hashes first, so a code that arrives always works at the counter.
    await runBatch(
      app.db,
      prepared.map((winner) =>
        app.db.update(entry).set({ pickupCodeHash: winner.hash }).where(eq(entry.id, winner.id)),
      ),
    );
    const alternate = (deadline: Date | null) => (deadline?.getTime() ?? 0) !== row.pickupEndsAt.getTime();
    try {
      await app.mailer.sendBatch(
        prepared.map((winner) => {
          const isAlternate = alternate(winner.pickupDeadline);
          const end = winner.pickupDeadline ?? row.pickupEndsAt;
          // An alternate's window starts when the win was released: its deadline less ALTERNATE_PICKUP_DAYS. Derived
          // from stored data, so a retry sends the same email under the same idempotency key.
          const start = isAlternate ? end.getTime() - ALTERNATE_PICKUP_DAYS * DAY_MS : row.pickupStartsAt.getTime();
          return {
            to: winner.email as string,
            ...pickupEmail({
              shopName: row.sponsorName,
              productName: row.productName,
              pickupAddress: row.sponsorAddress,
              pickupCode: formatPickupCode(winner.code),
              pickupWindow: `${formatInZone(start, row.timeZone)} to ${formatInZone(end, row.timeZone)}`,
              entryId: winner.id,
              resultsUrl: `${app.appUrl}/d/${row.slug}/results`,
              alternate: isAlternate,
            }),
          };
        }),
        `pickup-${await sha256Hex(prepared.map((winner) => winner.id).join(","))}`,
      );
    } catch (error) {
      log.error("drawing.pickup_email_failed", { drawingId: row.id, error: serializeError(error) });
      return { sent, failed: true, error };
    }
    await runBatch(
      app.db,
      chunks(
        prepared.map((winner) => winner.id),
        PARAMS_PER_STATEMENT,
      ).map((ids) =>
        app.db
          .update(entry)
          .set({ notifiedAt: new Date(now) })
          .where(inArray(entry.id, ids)),
      ),
    );
    sent += prepared.length;
  }
  return { sent, failed: false };
}

// ---------------------------------------------------------------- after the draw

export type ReleaseOutcome =
  { ok: true; offeredTo: string | null; emailFailed: boolean } | { ok: false; error: string };

/**
 * Releases a win that wasn't picked up by its deadline and offers it to the next alternate who hasn't had an offer,
 * with ALTERNATE_PICKUP_DAYS to pick up. Refused once RELEASE_DAYS_AFTER_PICKUP have passed since pickup ended, so
 * every deadline is over well before entrants' data is deleted RETENTION_DAYS after pickup ends.
 */
export async function releaseWin(
  app: MailContext,
  row: Drawing,
  entryId: string,
  now = Date.now(),
): Promise<ReleaseOutcome> {
  if (!row.drawnAt || row.purgedAt) return { ok: false, error: "There's nothing to release in this drawing." };
  if (now > releaseClosesAt(row).getTime()) {
    return {
      ok: false,
      error: `Wins can be released only until ${RELEASE_DAYS_AFTER_PICKUP} days after pickup ends, because entrants' details are deleted ${RETENTION_DAYS} days after it ends. This win stays unclaimed.`,
    };
  }
  const released = await app.db
    .update(entry)
    .set({ winStatus: "released" })
    .where(
      and(
        eq(entry.id, entryId),
        eq(entry.drawingId, row.id),
        eq(entry.winStatus, "won"),
        lte(entry.pickupDeadline, new Date(now)),
      ),
    )
    .returning({ id: entry.id });
  if (released.length === 0) {
    return { ok: false, error: "Only a win that wasn't picked up by its deadline can be released." };
  }
  log.info("drawing.win_released", { drawingId: row.id });

  const { order, winners } = await drawResult(app.db, row);
  const offered = new Set(
    (
      await app.db
        .select({ id: entry.id })
        .from(entry)
        .where(and(eq(entry.drawingId, row.id), isNotNull(entry.winStatus)))
    ).map(({ id }) => id),
  );
  for (const candidate of order.slice(winners)) {
    if (offered.has(candidate)) continue;
    const claimed = await app.db
      .update(entry)
      .set({ winStatus: "won", pickupDeadline: new Date(now + ALTERNATE_PICKUP_DAYS * DAY_MS) })
      .where(and(eq(entry.id, candidate), isNull(entry.winStatus), isNotNull(entry.email)))
      .returning({ id: entry.id });
    if (claimed.length === 0) continue;
    const sent = await sendPickupEmails(app, row, now);
    return { ok: true, offeredTo: candidate, emailFailed: sent.failed };
  }
  return { ok: true, offeredTo: null, emailFailed: false };
}

export type CounterLookup =
  | {
      ok: true;
      entryId: string;
      name: string;
      state: string;
      status: WinStatus;
      pickupDeadline: Date | null;
      pickedUpAt: Date | null;
    }
  | { ok: false; error: string };

const PICKUP_NOT_STARTED = "Pickup hasn't started yet.";
const NO_MATCH = "That code doesn't match a win in this drawing. Check it and try again.";

async function findByCode(app: Pick<MailContext, "db" | "secrets">, row: Drawing, code: string) {
  const normalized = normalizePickupCode(code);
  if (normalized.length !== 8) return undefined;
  return app.db
    .select()
    .from(entry)
    .where(
      and(
        eq(entry.drawingId, row.id),
        eq(entry.pickupCodeHash, await pickupCodeHash(pickupSecretFor(app.secrets, row), row.id, normalized)),
        inArray(entry.winStatus, ["won", "picked_up"]),
      ),
    )
    .get();
}

export async function lookupPickup(
  app: Pick<MailContext, "db" | "secrets">,
  row: Drawing,
  code: string,
  now = Date.now(),
): Promise<CounterLookup> {
  if (now < row.pickupStartsAt.getTime()) return { ok: false, error: PICKUP_NOT_STARTED };
  const found = await findByCode(app, row, code);
  if (!found?.winStatus || found.winStatus === "released") return { ok: false, error: NO_MATCH };
  return {
    ok: true,
    entryId: found.id,
    name: found.name ?? "",
    state: found.state ?? "",
    status: found.winStatus,
    pickupDeadline: found.pickupDeadline,
    pickedUpAt: found.pickedUpAt,
  };
}

export async function markPickedUp(
  app: Pick<MailContext, "db" | "secrets">,
  row: Drawing,
  code: string,
  now = Date.now(),
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  if (now < row.pickupStartsAt.getTime()) return { ok: false, error: PICKUP_NOT_STARTED };
  const found = await findByCode(app, row, code);
  if (!found) return { ok: false, error: NO_MATCH };
  if (found.winStatus === "picked_up") return { ok: false, error: "This win was already picked up." };
  const updated = await app.db
    .update(entry)
    .set({ winStatus: "picked_up", pickedUpAt: new Date(now) })
    .where(and(eq(entry.id, found.id), eq(entry.winStatus, "won")))
    .returning({ id: entry.id });
  if (updated.length === 0) return { ok: false, error: "This win was already picked up or released." };
  log.info("drawing.picked_up", { drawingId: row.id });
  return { ok: true, name: found.name ?? "" };
}

// ---------------------------------------------------------------- reports

export interface ResultRow {
  position: number;
  entryId: string;
  role: "winner" | "alternate";
  winStatus: WinStatus | null;
  name: string | null;
  email: string | null;
  state: string | null;
  pickupDeadline: Date | null;
  notifiedAt: Date | null;
  pickedUpAt: Date | null;
  /**
   * How many other counted entries have the same name (normalizeName). One person can enter from several email
   * addresses; the rules void that, and this is how the shop sees it. Zero once names are deleted.
   */
  sameName: number;
}

/** How many times each normalized name occurs; a missing (deleted) name counts nowhere. */
function nameCounts(names: readonly (string | null | undefined)[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const name of names) {
    const key = name ? normalizeName(name) : "";
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

const othersNamed = (counts: Map<string, number>, name: string | null | undefined) =>
  name ? Math.max(0, (counts.get(normalizeName(name)) ?? 0) - 1) : 0;

/** Every counted entry in draw order, with what the shop needs. Shop only: it has personal data. */
export async function resultRows(db: Database, row: Drawing): Promise<ResultRow[]> {
  if (!row.drawnAt) return [];
  const { order, winners } = await drawResult(db, row);
  const details = new Map(
    (
      await db
        .select()
        .from(entry)
        .where(and(eq(entry.drawingId, row.id), isNotNull(entry.confirmedAt)))
    ).map((found) => [found.id, found]),
  );
  const counts = nameCounts(order.map((entryId) => details.get(entryId)?.name));
  return order.map((entryId, index) => {
    const found = details.get(entryId);
    return {
      position: index + 1,
      entryId,
      role: index < winners ? "winner" : "alternate",
      winStatus: found?.winStatus ?? null,
      name: found?.name ?? null,
      email: found?.email ?? null,
      state: found?.state ?? null,
      pickupDeadline: found?.pickupDeadline ?? null,
      notifiedAt: found?.notifiedAt ?? null,
      pickedUpAt: found?.pickedUpAt ?? null,
      sameName: othersNamed(counts, found?.name),
    };
  });
}

/** One CSV cell. A leading quote stops spreadsheets from running an entrant's text as a formula. */
function csvCell(value: string): string {
  const safe = /^\s*[=+\-@]|^[\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function resultsCsv(rows: readonly ResultRow[]): string {
  const iso = (date: Date | null) => date?.toISOString() ?? "";
  const lines = [
    [
      "position",
      "entry_id",
      "role",
      "status",
      "name",
      "email",
      "state",
      "pickup_deadline_utc",
      "emailed_at_utc",
      "picked_up_at_utc",
      "entries_with_same_name",
    ],
    ...rows.map((r) => [
      String(r.position),
      r.entryId,
      r.role,
      r.winStatus ?? "",
      r.name ?? "",
      r.email ?? "",
      r.state ?? "",
      iso(r.pickupDeadline),
      iso(r.notifiedAt),
      iso(r.pickedUpAt),
      r.sameName > 0 ? String(r.sameName + 1) : "",
    ]),
  ];
  return `\uFEFF${lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** Counts for the shop's drawing page. */
export async function entryCounts(db: Database, drawingId: string) {
  const rows = await db
    .select({
      confirmedAt: entry.confirmedAt,
      winStatus: entry.winStatus,
      notifiedAt: entry.notifiedAt,
      name: entry.name,
    })
    .from(entry)
    .where(eq(entry.drawingId, drawingId));
  const confirmed = rows.filter((r) => r.confirmedAt);
  const counts = nameCounts(confirmed.map((r) => r.name));
  return {
    /** Confirmed entries whose name another confirmed entry shares. */
    sharingAName: confirmed.filter((r) => othersNamed(counts, r.name) > 0).length,
    confirmed: rows.filter((r) => r.confirmedAt).length,
    unconfirmed: rows.filter((r) => !r.confirmedAt).length,
    waitingForEmail: rows.filter((r) => r.winStatus === "won" && !r.notifiedAt).length,
  };
}
