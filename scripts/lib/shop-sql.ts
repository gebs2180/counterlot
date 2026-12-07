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
 * Creates the shop's user (confirmed, without a password: the shop sets one through "Forgot password") and its
 * profile, or updates the profile when the user already has one. Never touches an existing password.
 */
export function buildShopSql(input: ShopInput & { now: number }): string {
  const email = quote(input.email.trim().toLowerCase());
  const { now } = input;
  const statements = [
    `INSERT INTO user (id, name, email, email_verified, created_at, updated_at) SELECT ${quote(crypto.randomUUID())}, ${quote(input.name)}, ${email}, 1, ${now}, ${now} WHERE NOT EXISTS (SELECT 1 FROM user WHERE email = ${email});`,
    `UPDATE user SET email_verified = 1, updated_at = ${now} WHERE email = ${email};`,
    `INSERT INTO shop (id, user_id, name, city, state, pickup_address, contact_email, time_zone, created_at, updated_at) SELECT ${quote(crypto.randomUUID())}, id, ${quote(input.name)}, ${quote(input.city)}, ${quote(input.state)}, ${quote(input.pickupAddress)}, ${quote(input.contactEmail.trim().toLowerCase())}, ${quote(input.timeZone)}, ${now}, ${now} FROM user WHERE email = ${email} ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, city = excluded.city, state = excluded.state, pickup_address = excluded.pickup_address, contact_email = excluded.contact_email, time_zone = excluded.time_zone, updated_at = excluded.updated_at;`,
  ];
  return `${statements.join("\n")}\n`;
}
