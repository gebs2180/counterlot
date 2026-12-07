/**
 * Guards for the legal rules that live in code (Zach, 2026-12-05): no paid, purchase-linked or bonus entry anywhere,
 * fixed price wording, and never the words "raffle" or "lottery". If one of these fails, the change needs Zach's
 * decision first: don't edit the test to make it pass.
 */
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { drawing, entry } from "~/db/schema";
import { MIN_AGE, PER_WINNER_LIMIT, PRICE_NOTE, RULES_VERSION } from "~/lib/drawings";
import { officialRules } from "~/lib/rules";
import { ALWAYS_EXCLUDED, isEligibleState } from "~/lib/states";

const sources = import.meta.glob<string>(["/app/**/*.{ts,tsx}", "/workers/**/*.ts", "/scripts/**/*.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("free entry, enforced by the data model", () => {
  it("gives entries no way to carry a payment, a purchase or a weight", () => {
    expect(Object.keys(getTableColumns(entry)).sort()).toEqual(
      [
        "id",
        "drawingId",
        "email",
        "normalizedEmail",
        "name",
        "state",
        "confirmTokenHash",
        "confirmTokenExpiresAt",
        "confirmedAt",
        "drawPosition",
        "winStatus",
        "pickupCodeHash",
        "pickupDeadline",
        "notifiedAt",
        "pickedUpAt",
        "outcomeEmailedAt",
        "createdAt",
        "updatedAt",
      ].sort(),
    );
  });

  it("gives drawings no price, fee, deposit, purchase or bonus setting", () => {
    const columns = Object.keys(getTableColumns(drawing)).join(" ").toLowerCase();
    for (const word of ["price", "fee", "deposit", "hold", "purchase", "loyalty", "bonus", "weight", "multiplier"]) {
      expect(columns).not.toContain(word);
    }
  });

  it("fixes the price wording, the limit and the age", () => {
    expect(PRICE_NOTE).toBe("Your normal posted price, paid at pickup");
    expect(PER_WINNER_LIMIT).toBe(1);
    expect(MIN_AGE).toBe(18);
  });

  it("never lets NY, FL or RI in, whatever a drawing stores", () => {
    expect(ALWAYS_EXCLUDED).toEqual(["FL", "NY", "RI"]);
    for (const state of ALWAYS_EXCLUDED) expect(isEligibleState(state, "")).toBe(false);
    expect(isEligibleState("OH", "")).toBe(true);
  });
});

describe("wording", () => {
  it("never says raffle or lottery in the app", () => {
    const found = Object.entries(sources)
      .filter(([, text]) => /raffle|lottery|sweepstake/i.test(text))
      .map(([file]) => file);
    expect(found).toEqual([]);
  });

  it("puts the required parts in the official rules", () => {
    const { sections } = officialRules(
      {
        productName: "Booster box",
        quantity: 3,
        opensAt: new Date("2026-12-10T15:00:00Z"),
        closesAt: new Date("2026-12-12T15:00:00Z"),
        pickupStartsAt: new Date("2026-12-13T15:00:00Z"),
        pickupEndsAt: new Date("2026-12-20T15:00:00Z"),
        excludedStates: "FL,NY,RI,TX",
        sponsorName: "Corner Cards",
        sponsorAddress: "1 Main St, Columbus, OH",
        sponsorEmail: "owner@corner.test",
        timeZone: "America/New_York",
        seedHash: "ab".repeat(32),
        rulesVersion: 1,
      },
      { entry: "https://x.test/d/s", results: "https://x.test/d/s/results", privacy: "https://x.test/#privacy" },
    );
    const text = sections.map((s) => `${s.heading}\n${s.paragraphs.join("\n")}`).join("\n");
    for (const part of [
      "NO PURCHASE OR PAYMENT OF ANY KIND IS NECESSARY",
      "The sponsor is Corner Cards, 1 Main St, Columbus, OH",
      "Counterlot administers the drawing",
      "18 or older",
      "Void in Florida, New York, Rhode Island, Texas",
      "Dec 10, 2026",
      "Odds",
      "one entry per person",
      "How winners are told",
      "normal posted price",
      "ab".repeat(32),
      "can't change after entries open",
    ]) {
      expect(text).toContain(part);
    }
  });
});

describe("rules versions", () => {
  const drawingWith = (rulesVersion: number) => ({
    productName: "Booster box",
    quantity: 3,
    opensAt: new Date("2026-12-10T15:00:00Z"),
    closesAt: new Date("2026-12-12T15:00:00Z"),
    pickupStartsAt: new Date("2026-12-13T15:00:00Z"),
    pickupEndsAt: new Date("2026-12-20T15:00:00Z"),
    excludedStates: "FL,NY,RI",
    sponsorName: "Corner Cards",
    sponsorAddress: "1 Main St, Columbus, OH",
    sponsorEmail: "owner@corner.test",
    timeZone: "America/New_York",
    seedHash: "ab".repeat(32),
    rulesVersion,
  });
  const urls = { entry: "https://x.test/d/s", results: "https://x.test/d/s/results", privacy: "https://x.test/#p" };
  const textOf = (rulesVersion: number) =>
    officialRules(drawingWith(rulesVersion), urls)
      .sections.flatMap((s) => s.paragraphs)
      .join("\n");

  it("keeps version 1's words for drawings that opened under them", () => {
    expect(textOf(1)).toContain("the sponsor starts a random draw");
    expect(textOf(1)).toContain("Entrants who don't win get no email");
  });

  it("promises the automatic draw and the backup-list email from version 2", () => {
    expect(textOf(2)).toContain("It runs by itself within minutes of the close");
    expect(textOf(2)).toContain("their place on the backup list");
    expect(textOf(2)).not.toContain("get no email");
    expect(textOf(2)).not.toContain("days have passed since pickup ended");
  });

  it("limits releases to alternates to 7 days after pickup ends from version 3, which new drawings get", () => {
    expect(RULES_VERSION).toBe(3);
    expect(textOf(3)).toContain("It runs by itself within minutes of the close");
    expect(textOf(3)).toContain("no alternates are left, or 7 days have passed since pickup ended");
  });
});
