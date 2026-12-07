/**
 * Entering a drawing. In order: honeypot, validation (including the age gate and the state), limits per network and
 * per address, Turnstile (when configured), a limit per drawing, then the write and the confirmation email.
 *
 * Nothing is stored until every check passes, so a refused entrant (under 18, under 13, an excluded state) leaves no
 * trace in the database. The date of birth is never stored. After an age refusal the browser gets a cookie that
 * holds no date of birth (AGE_REFUSAL_COOKIE) and refuses that browser's tries at this drawing for a day, so a child
 * can't go back and type another year (the FTC's COPPA guidance on neutral age screens). There is no field, parameter or path for a payment, purchase, loyalty
 * number or bonus entry, and one address can hold one entry per drawing.
 */
import { and, eq, exists, gt, isNull } from "drizzle-orm";
import { z } from "zod";

import { drawing, entry } from "../db/schema";
import { ageOn } from "./age";
import type { AppContext } from "./app-context.server";
import { sha256Hex } from "./draw";
import { confirmEntryEmail } from "./drawing-emails";
import { AGE_REFUSAL_HOURS, CONFIRM_LINK_HOURS, DRAWING_LIMITS, drawingPhase, MIN_AGE } from "./drawings";
import type { Mailer } from "./email.server";
import { normalizeEmail } from "./email-identity";
import { formText } from "./forms";
import { log, serializeError } from "./log.server";
import { clientKey, deleteOldAttempts, takeAttempt } from "./rate-limit.server";
import type { Drawing } from "./shop.server";
import { isEligibleState, isStateCode, US_STATES } from "./states";
import { verifyTurnstile } from "./turnstile.server";
import { HONEYPOT_FIELD, TURNSTILE_FIELD } from "./waitlist";
import { formatInZone, wallTime } from "./zoned-time";

const HOUR_MS = 60 * 60 * 1000;
export const ENTRY_LIMITS = {
  /**
   * Customers at the counter share the shop's Wi-Fi, so one network address can be a whole release night (60 to 150
   * people, more for a big set). Turnstile and the per-address and per-drawing limits stop abuse; this only caps a
   * single network flooding every drawing at once.
   */
  perNetworkPerHour: 500,
  perAddressPerHour: 3,
  perDrawingPerHour: 3000,
} as const;

/** The same words for every age refusal, so the form doesn't teach anyone which answer gets in. */
export const AGE_REFUSAL = "Sorry, you can't enter this drawing.";

/**
 * The cookie an age refusal sets: one per drawing (the slug is in its name), HttpOnly, for AGE_REFUSAL_HOURS. Its
 * value is a constant: it records that this browser was refused, never the date of birth or anything typed.
 */
export function ageRefusalCookieName(slug: string): string {
  return `age_refused_${slug}`;
}

export function ageRefusalCookie(slug: string, secure: boolean): string {
  return [
    `${ageRefusalCookieName(slug)}=1`,
    "Path=/d",
    `Max-Age=${AGE_REFUSAL_HOURS * 60 * 60}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

function hasAgeRefusal(request: Request, slug: string): boolean {
  const name = ageRefusalCookieName(slug);
  return (request.headers.get("cookie") ?? "").split(";").some((part) => part.trim().split("=", 1)[0] === name);
}

const EntryInput = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(DRAWING_LIMITS.email, "That email address is too long.")
    .pipe(z.email("Enter your email address, like you@example.com.")),
  name: z
    .string()
    .trim()
    .min(1, "Enter your name as it appears on your photo ID.")
    .max(DRAWING_LIMITS.entrantName, `Keep your name under ${DRAWING_LIMITS.entrantName} characters.`),
  state: z.string().refine(isStateCode, "Choose the state you live in."),
});

export type EntryValues = Record<"email" | "name" | "state" | "birthYear" | "birthMonth" | "birthDay", string>;

export type EntryResult =
  { entered: true } | { entered: false; status: number; error: string; values: Partial<EntryValues> };

export async function submitEntry(
  app: Pick<AppContext, "db" | "config" | "responseHeaders">,
  mailer: Mailer,
  request: Request,
  form: FormData,
  row: Drawing,
  now = Date.now(),
): Promise<EntryResult> {
  // Scripts get the same answer as people, so they learn nothing.
  if (formText(form, HONEYPOT_FIELD)) {
    log.info("entry.honeypot");
    return { entered: true };
  }
  const values: EntryValues = {
    email: formText(form, "email"),
    name: formText(form, "name"),
    state: formText(form, "state"),
    birthYear: formText(form, "birthYear"),
    birthMonth: formText(form, "birthMonth"),
    birthDay: formText(form, "birthDay"),
  };
  // A refused entry never echoes the date of birth back.
  const kept = { email: values.email, name: values.name, state: values.state };
  const refuse = (status: number, error: string): EntryResult => ({ entered: false, status, error, values: kept });

  if (drawingPhase(row, now) !== "open" || row.purgedAt) return refuse(409, "This drawing isn't taking entries.");

  // Refused on age earlier today in this browser: the same answer, whatever is typed now, and nothing echoed back.
  const ageRefused = (): EntryResult => {
    app.responseHeaders.append("Set-Cookie", ageRefusalCookie(row.slug, app.config.appUrl.startsWith("https:")));
    return { entered: false, status: 403, error: AGE_REFUSAL, values: {} };
  };
  if (hasAgeRefusal(request, row.slug)) return { entered: false, status: 403, error: AGE_REFUSAL, values: {} };

  const age = ageOn(
    { year: Number(values.birthYear), month: Number(values.birthMonth), day: Number(values.birthDay) },
    // Today's date where the shop is, not in UTC, which is already tomorrow on a US evening.
    wallTime(now, row.timeZone),
  );
  if (age === null) return refuse(400, "Enter your date of birth.");
  // Under 13 or under 18 get the same answer. Nothing typed into the form is kept, not even in the answer.
  if (age < MIN_AGE) return ageRefused();

  const parsed = EntryInput.safeParse(values);
  if (!parsed.success) return refuse(400, parsed.error.issues[0]?.message ?? "Check the form and try again.");
  const { email, name, state } = parsed.data;
  // One entry per inbox: "Ann+x@gmail.com" and "a.nn@googlemail.com" are the same entrant. Mail goes to `email`.
  const inbox = normalizeEmail(email);
  if (!isEligibleState(state, row.excludedStates)) {
    return refuse(403, `Sorry, this drawing isn't open to residents of ${US_STATES[state]}.`);
  }

  const { db, config } = app;
  const busy = "Too many tries for now. Wait an hour, then try again.";
  await deleteOldAttempts(db, now);
  const networkKey = await clientKey(request, config.authSecret, "entry");
  if (!(await takeAttempt(db, { key: networkKey, max: ENTRY_LIMITS.perNetworkPerHour, windowMs: HOUR_MS, now }))) {
    log.warn("entry.rate_limited", { scope: "network" });
    return refuse(429, busy);
  }

  if (config.turnstile) {
    const result = await verifyTurnstile({
      secretKey: config.turnstile.secretKey,
      token: formText(form, TURNSTILE_FIELD),
      ip: request.headers.get("cf-connecting-ip"),
    });
    if (result === "failed") return refuse(400, "The spam check didn't pass. Wait for it to finish, then try again.");
    if (result === "unavailable") return refuse(503, "The spam check isn't responding. Try again in a minute.");
  }

  // After the spam check, so failed bot tries can't use up someone else's address.
  const addressKey = `entry-address:${await sha256Hex(`${config.authSecret}:${row.id}:${inbox}`)}`;
  if (!(await takeAttempt(db, { key: addressKey, max: ENTRY_LIMITS.perAddressPerHour, windowMs: HOUR_MS, now }))) {
    log.warn("entry.rate_limited", { scope: "address" });
    return refuse(429, busy);
  }

  const drawingKey = `entry-drawing:${row.id}`;
  if (!(await takeAttempt(db, { key: drawingKey, max: ENTRY_LIMITS.perDrawingPerHour, windowMs: HOUR_MS, now }))) {
    log.warn("entry.rate_limited", { scope: "drawing" });
    return refuse(429, busy);
  }

  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const expiresAt = new Date(Math.min(now + CONFIRM_LINK_HOURS * HOUR_MS, row.closesAt.getTime()));
  const fields = { name, state, confirmTokenHash: await sha256Hex(token), confirmTokenExpiresAt: expiresAt };
  // One row per inbox (exact repeats and other spellings alike). A second try before confirming replaces the details
  // and sends a new link to the spelling just typed; the row keeps the first spelling. After confirming, nothing
  // changes and nothing is sent, and the answer looks the same.
  const written = await db
    .insert(entry)
    .values({ drawingId: row.id, email, normalizedEmail: inbox, ...fields, createdAt: new Date(now) })
    .onConflictDoUpdate({
      target: [entry.drawingId, entry.normalizedEmail],
      set: fields,
      setWhere: isNull(entry.confirmedAt),
    })
    .returning({ id: entry.id });
  if (written.length === 0) {
    log.info("entry.already_confirmed");
    return { entered: true };
  }

  try {
    await mailer.send({
      to: email,
      ...confirmEntryEmail({
        shopName: row.sponsorName,
        productName: row.productName,
        closesAt: formatInZone(row.closesAt, row.timeZone),
        url: `${config.appUrl}/d/${row.slug}/confirm?${new URLSearchParams({ token }).toString()}`,
      }),
    });
  } catch (error) {
    log.error("entry.email_failed", { error: serializeError(error) });
    return refuse(503, "We couldn't send the confirmation email. Try again in a minute.");
  }
  log.info("entry.created", { drawingId: row.id });
  return { entered: true };
}

export type ConfirmResult = { ok: true; entryId: string; already: boolean } | { ok: false; error: string };

const BAD_LINK = "This link doesn't work. It may have expired: enter again to get a new one.";

/** Confirms the entry the emailed link names. It counts only if confirmed before entries close. */
export async function confirmEntry(
  app: Pick<AppContext, "db">,
  row: Drawing,
  token: string,
  now = Date.now(),
): Promise<ConfirmResult> {
  if (!/^[0-9a-f]{64}$/.test(token)) return { ok: false, error: BAD_LINK };
  const tokenHash = await sha256Hex(token);
  const found = await app.db
    .select({ id: entry.id, confirmedAt: entry.confirmedAt, expiresAt: entry.confirmTokenExpiresAt })
    .from(entry)
    .where(and(eq(entry.drawingId, row.id), eq(entry.confirmTokenHash, tokenHash)))
    .get();
  if (!found) return { ok: false, error: BAD_LINK };
  if (found.confirmedAt) return { ok: true, entryId: found.id, already: true };
  const closed = { ok: false, error: "Entries have closed, so this entry can't count." } as const;
  if (drawingPhase(row, now) !== "open") return closed;
  // The phase check above read `row` earlier: the drawing's state is checked again in the same statement as the
  // write, so a confirmation can't land after the close or once the draw has counted the entries.
  const stillOpen = exists(
    app.db
      .select({ id: drawing.id })
      .from(drawing)
      .where(and(eq(drawing.id, row.id), isNull(drawing.drawnAt), gt(drawing.closesAt, new Date(now)))),
  );
  const confirmed = await app.db
    .update(entry)
    .set({ confirmedAt: new Date(now) })
    .where(
      and(
        eq(entry.id, found.id),
        eq(entry.confirmTokenHash, tokenHash),
        isNull(entry.confirmedAt),
        gt(entry.confirmTokenExpiresAt, new Date(now)),
        stillOpen,
      ),
    )
    .returning({ id: entry.id });
  if (confirmed.length === 0) {
    const current = await app.db
      .select({ drawnAt: drawing.drawnAt, closesAt: drawing.closesAt })
      .from(drawing)
      .where(eq(drawing.id, row.id))
      .get();
    if (!current || current.drawnAt || current.closesAt.getTime() <= now) return closed;
    return { ok: false, error: BAD_LINK };
  }
  log.info("entry.confirmed", { drawingId: row.id });
  return { ok: true, entryId: found.id, already: false };
}
