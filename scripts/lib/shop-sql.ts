/** The SQL behind scripts/create-shop.ts. No Node imports, so a test can run it against a real D1. */

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

export interface ShopInput {
  /** The address the shop signs in with. */
  email: string;
  name: string;
  city: string;
  /** Two-letter US state code. */
  state: string;
  pickupAddress: string;
  contactEmail: string;
  timeZone: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Problems with the input, in words, or an empty list. */
export function checkShopInput(input: ShopInput, isState: (code: string) => boolean): string[] {
  const problems: string[] = [];
  if (!EMAIL.test(input.email)) problems.push("The sign-in email doesn't look like an email address.");
  if (!EMAIL.test(input.contactEmail)) problems.push("The contact email doesn't look like an email address.");
  if (!input.name || input.name.length > 120) problems.push("The shop name must be 1 to 120 characters.");
  if (!input.city || input.city.length > 80) problems.push("The city must be 1 to 80 characters.");
  if (!isState(input.state)) problems.push("The state must be a two-letter US state code, like OH.");
  if (!input.pickupAddress || input.pickupAddress.length > 200) {
    problems.push("The pickup address must be 1 to 200 characters.");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: input.timeZone });
  } catch {
    problems.push("The time zone must be an IANA name, like America/New_York.");
  }
  return problems;
}

/**
 * Creates the shop's user (confirmed, without a password) and its profile, or updates the profile when the user
 * already has one. Keeps the password of a confirmed account. An account nobody confirmed yet loses the one typed at
 * sign-up, which proves nothing about who typed it, so the shop chooses its own. A new shop's welcome email is due
 * (welcome_sent_at is null), and a rerun makes it due again while the shop hasn't set a password: the 5-minute cron
 * sends it with a fresh "Set your password" link (app/lib/jobs.server.ts).
 */
export function buildShopSql(input: ShopInput & { now: number }): string {
  const email = quote(input.email.trim().toLowerCase());
  const { now } = input;
  const unconfirmed = `(SELECT id FROM user WHERE email = ${email} AND email_verified = 0)`;
  const statements = [
    `DELETE FROM session WHERE user_id IN ${unconfirmed};`,
    `DELETE FROM account WHERE provider_id = 'credential' AND user_id IN ${unconfirmed};`,
    `INSERT INTO user (id, name, email, email_verified, created_at, updated_at) SELECT ${quote(crypto.randomUUID())}, ${quote(input.name)}, ${email}, 1, ${now}, ${now} WHERE NOT EXISTS (SELECT 1 FROM user WHERE email = ${email});`,
    `UPDATE user SET email_verified = 1, updated_at = ${now} WHERE email = ${email};`,
    `INSERT INTO shop (id, user_id, name, city, state, pickup_address, contact_email, time_zone, created_at, updated_at) SELECT ${quote(crypto.randomUUID())}, id, ${quote(input.name)}, ${quote(input.city)}, ${quote(input.state)}, ${quote(input.pickupAddress)}, ${quote(input.contactEmail.trim().toLowerCase())}, ${quote(input.timeZone)}, ${now}, ${now} FROM user WHERE email = ${email} ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, city = excluded.city, state = excluded.state, pickup_address = excluded.pickup_address, contact_email = excluded.contact_email, time_zone = excluded.time_zone, updated_at = excluded.updated_at;`,
    `UPDATE shop SET welcome_sent_at = NULL WHERE user_id = (SELECT id FROM user WHERE email = ${email}) AND NOT EXISTS (SELECT 1 FROM account WHERE account.user_id = shop.user_id AND account.provider_id = 'credential' AND account.password IS NOT NULL);`,
  ];
  return `${statements.join("\n")}\n`;
}
