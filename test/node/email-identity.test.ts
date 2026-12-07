/** One entry per inbox: the normalizer, and the migration's SQL backfill, which must give the same keys. */
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { normalizeEmail, normalizeName } from "../../app/lib/email-identity.ts";

describe("normalizeName", () => {
  it("ignores accents, case, punctuation and spaces", () => {
    for (const name of ["José  O'Neil", "jose oneil", "JOSE O NEIL", "Jose O-Neil"]) {
      expect(normalizeName(name)).toBe("joseoneil");
    }
    expect(normalizeName("Mary-Ann Lee")).toBe(normalizeName("Mary Ann Lee"));
    expect(normalizeName("Ann Lee")).not.toBe(normalizeName("Anne Lee"));
  });
});

describe("normalizeEmail", () => {
  it.each([
    ["Ann@Example.Test", "ann@example.test"],
    ["ann+drawing@example.test", "ann@example.test"],
    ["ann+a+b@example.test", "ann@example.test"],
    ["a.n.n@gmail.com", "ann@gmail.com"],
    ["A.Nn+Box@GMail.com", "ann@gmail.com"],
    ["ann@googlemail.com", "ann@gmail.com"],
    ["a.nn+x@googlemail.com", "ann@gmail.com"],
    ["a.nn@example.test", "a.nn@example.test"],
    ["a.nn@sub.gmail.com", "a.nn@sub.gmail.com"],
    ["+tag@example.test", "+tag@example.test"],
  ])("%s is %s", (typed, key) => {
    expect(normalizeEmail(typed)).toBe(key);
  });

  it("keeps dotted addresses at other domains apart", () => {
    expect(normalizeEmail("ann.lee@example.test")).not.toBe(normalizeEmail("annlee@example.test"));
  });
});

describe("migration 0005's backfill", () => {
  const sql = readFileSync(new URL("../../migrations/0005_entry_normalized_email.sql", import.meta.url), "utf8");
  const backfill = sql
    .split("--> statement-breakpoint")
    .map((part) => part.trim())
    .find((part) => part.includes("UPDATE `entry`"));

  function run(rows: { id: string; drawing: string; email: string | null; confirmed?: number; created: number }[]) {
    const db = new DatabaseSync(":memory:");
    db.exec(
      "CREATE TABLE entry (id text primary key, drawing_id text, email text, normalized_email text, confirmed_at integer, created_at integer)",
    );
    const insert = db.prepare(
      "INSERT INTO entry (id, drawing_id, email, confirmed_at, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    for (const row of rows) insert.run(row.id, row.drawing, row.email, row.confirmed ?? null, row.created);
    db.exec(backfill ?? "");
    const keys = db.prepare("SELECT id, normalized_email AS keyed FROM entry ORDER BY id").all() as {
      id: string;
      keyed: string | null;
    }[];
    return Object.fromEntries(keys.map((row) => [row.id, row.keyed]));
  }

  it("gives the same keys as normalizeEmail", () => {
    const emails = [
      "ann@example.test",
      "bo+x@example.test",
      "c.d@gmail.com",
      "e.f+g@googlemail.com",
      "h.i@example.test",
      "+tag@example.test",
      "j@sub.gmail.com",
    ];
    const keys = run(emails.map((email, i) => ({ id: `r${i}`, drawing: `d${i}`, email, created: i })));
    emails.forEach((email, i) => expect(keys[`r${i}`]).toBe(normalizeEmail(email)));
  });

  it("keys one row of a duplicate set, a confirmed one first, and skips deleted addresses", () => {
    const keys = run([
      { id: "a", drawing: "d", email: "ann+1@gmail.com", created: 1 },
      { id: "b", drawing: "d", email: "a.nn@gmail.com", created: 2, confirmed: 5 },
      { id: "c", drawing: "d", email: "ann@googlemail.com", created: 3 },
      { id: "d", drawing: "other", email: "ann@gmail.com", created: 4 },
      { id: "e", drawing: "d", email: null, created: 5 },
    ]);
    expect(keys).toEqual({ a: null, b: "ann@gmail.com", c: null, d: "ann@gmail.com", e: null });
  });
});
