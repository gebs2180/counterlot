import { describe, expect, it } from "vitest";

import { buildShopSql, checkShopInput } from "../../scripts/lib/shop-sql.ts";

const GOOD = {
  email: "owner@shop.test",
  name: "Corner Cards",
  city: "Columbus",
  state: "OH",
  pickupAddress: "1 Main St",
  contactEmail: "hello@shop.test",
  timeZone: "America/New_York",
};
const isState = (code: string) => ["OH", "NY"].includes(code);

describe("shop:create input", () => {
  it("accepts a complete shop", () => {
    expect(checkShopInput(GOOD, isState)).toEqual([]);
  });

  it.each([
    ["email", { email: "nope" }],
    ["contact email", { contactEmail: "" }],
    ["name", { name: "" }],
    ["city", { city: "x".repeat(81) }],
    ["state", { state: "Ohio" }],
    ["address", { pickupAddress: "" }],
    ["time zone", { timeZone: "Mars/Olympus" }],
  ])("refuses a bad %s", (_, change) => {
    expect(checkShopInput({ ...GOOD, ...change }, isState)).toHaveLength(1);
  });

  it("quotes values so a name can't break out of the SQL, and never writes a password", () => {
    const sql = buildShopSql({ ...GOOD, name: "Bob's'); DROP TABLE user; --", now: 1 });
    expect(sql).toContain("'Bob''s''); DROP TABLE user; --'");
    // It reads `account` (has the shop set a password yet?) and clears an unconfirmed one: it never writes one.
    expect(sql).not.toMatch(/INTO account|UPDATE account|SET password|password =/i);
  });
});
