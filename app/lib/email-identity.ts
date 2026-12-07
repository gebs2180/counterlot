/**
 * One entry per inbox, not per spelling. `normalizeEmail` maps the spellings of one address that reach the same inbox
 * to one key, which the database keeps unique per drawing (`entry.normalizedEmail`). Mail still goes to the address
 * as typed.
 *
 * - Lowercase the whole address.
 * - Every domain: drop a `+tag` from the local part (`ann+x@shop.test` is `ann@shop.test`).
 * - gmail.com and googlemail.com: also drop dots from the local part, and treat googlemail.com as gmail.com.
 *
 * migrations/0005_entry_normalized_email.sql backfills older rows with the same rules in SQL: change them together.
 */

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

export function normalizeEmail(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.indexOf("@");
  if (at <= 0) return lower;
  let local = lower.slice(0, at);
  let domain = lower.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus >= 0) local = local.slice(0, plus);
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  // An address that is all tag ("+x@shop.test") keeps its full spelling rather than becoming "@shop.test".
  return local ? `${local}@${domain}` : lower;
}
