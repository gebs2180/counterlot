/**
 * Drawing facts the pages and the server share. The fixed rules live here as constants, not as columns, so no shop
 * and no form can change them: free entry, one item per winner, 18 and over, the normal posted price at pickup.
 */

/** The only price wording a drawing ever shows. */
export const PRICE_NOTE = "Your normal posted price, paid at pickup";
export const PER_WINNER_LIMIT = 1;
export const MIN_AGE = 18;
/** Under this age the entry form stores nothing at all (COPPA). */
export const COPPA_AGE = 13;
/** How long an alternate has to pick up a win the shop released to them. */
export const ALTERNATE_PICKUP_DAYS = 3;
/** Entrants' personal data is deleted this long after the pickup window ends. */
export const RETENTION_DAYS = 30;
/**
 * A shop can release an unclaimed win to an alternate until this long after the pickup window ends, so the
 * alternate's own deadline (ALTERNATE_PICKUP_DAYS later) is always well before the RETENTION_DAYS deletion.
 */
export const RELEASE_DAYS_AFTER_PICKUP = 7;

/** The last moment a shop can release a win in this drawing (RELEASE_DAYS_AFTER_PICKUP after pickup ends). */
export function releaseClosesAt(drawing: { pickupEndsAt: Date }): Date {
  return new Date(drawing.pickupEndsAt.getTime() + RELEASE_DAYS_AFTER_PICKUP * DAY_MS);
}
/** How long a browser refused by the age check stays refused for that drawing (app/lib/entries.server.ts). */
export const AGE_REFUSAL_HOURS = 24;
/** How long an entry confirmation link works (and never past the close). */
export const CONFIRM_LINK_HOURS = 24;

/** The official rules text version new drawings use (app/lib/rules.ts). */
export const RULES_VERSION = 3;
/** The first official-rules version that promises the automatic draw and outcome emails (app/lib/rules.ts). */
export const AUTOMATIC_RULES_VERSION = 2;
/** The platform terms shops accept (app/routes/terms.tsx). */
export const TERMS_VERSION = "2026-12-06";

export const DRAWING_LIMITS = {
  productName: 120,
  maxQuantity: 200,
  /** Longest a drawing may take entries. */
  maxOpenDays: 60,
  maxPickupDays: 30,
  entrantName: 100,
  email: 254,
} as const;

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The draw waits this long after entries close, so a confirmation that started on a server whose clock runs a little
 * behind has finished (or been refused) before the entries are counted. runDraw also refuses to claim a drawing whose
 * count of confirmed entries changed while it ran.
 */
export const DRAW_GRACE_MS = 60 * 1000;

export type DrawingPhase = "scheduled" | "open" | "closed" | "drawn";

export function drawingPhase(
  drawing: { opensAt: Date; closesAt: Date; drawnAt: Date | null },
  now = Date.now(),
): DrawingPhase {
  if (drawing.drawnAt) return "drawn";
  if (now < drawing.opensAt.getTime()) return "scheduled";
  if (now < drawing.closesAt.getTime()) return "open";
  return "closed";
}

export const PHASE_LABEL: Record<DrawingPhase, string> = {
  scheduled: "Not open yet",
  open: "Open for entries",
  closed: "Closed, ready to draw",
  drawn: "Drawn",
};

/** Pickup codes: 8 characters from 31 without look-alikes (no 0, O, 1, I or L), shown as XXXX-XXXX. */
export const PICKUP_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Uppercase with spaces and dashes dropped: what a shop types or scans becomes the form that was hashed. */
export function normalizePickupCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "").slice(0, 32);
}

export function formatPickupCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
