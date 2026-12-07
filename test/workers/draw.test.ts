/** The verifiable draw: same inputs, same order; any change to the seed or the entries shows up. */
import { describe, expect, it } from "vitest";

import { checkDraw, drawOrder, newSeed, SEED_PATTERN, sha256Hex } from "~/lib/draw";

const SEED = "0".repeat(63) + "1";
const ids = (n: number) => Array.from({ length: n }, (_, i) => `entry-${String(i).padStart(4, "0")}`);

describe("the draw", () => {
  it("commits with SHA-256 of the seed text", async () => {
    // printf %s abc | sha256sum
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(newSeed()).toMatch(SEED_PATTERN);
    expect(newSeed()).not.toBe(newSeed());
  });

  it("gives the same order for the same seed and entries, whatever order they arrive in", async () => {
    const entries = ids(50);
    const first = await drawOrder(SEED, entries);
    expect(await drawOrder(SEED, [...entries].reverse())).toEqual(first);
    expect(await drawOrder(SEED, entries)).toEqual(first);
    expect([...first].sort()).toEqual(entries);
    expect(first).not.toEqual(entries);
  });

  it("matches a separate implementation of the published method, so the method can't drift unnoticed", async () => {
    // Computed with Node's createHash from the words in DRAW_METHOD, not with app/lib/draw.ts.
    expect(await drawOrder(SEED, ["e", "c", "a", "d", "b"])).toEqual(["b", "a", "d", "c", "e"]);
  });

  it("gives a different order for a different seed", async () => {
    const entries = ids(30);
    expect(await drawOrder(newSeed(), entries)).not.toEqual(await drawOrder(SEED, entries));
  });

  it("handles no entries and one entry", async () => {
    expect(await drawOrder(SEED, [])).toEqual([]);
    expect(await drawOrder(SEED, ["only"])).toEqual(["only"]);
  });

  it("refuses a malformed seed and duplicate entries", async () => {
    await expect(drawOrder("not-a-seed", ["a"])).rejects.toThrow();
    await expect(drawOrder(SEED, ["a", "a"])).rejects.toThrow();
  });

  it("gives every entry the same chance of winning", async () => {
    // 3 entries, 1 winner, 900 seeds: each should win about 300 times.
    const wins = new Map<string, number>();
    for (let i = 0; i < 900; i += 1) {
      const seed = await sha256Hex(`seed-${i}`);
      const [winner] = await drawOrder(seed, ["a", "b", "c"]);
      wins.set(winner as string, (wins.get(winner as string) ?? 0) + 1);
    }
    for (const id of ["a", "b", "c"]) {
      expect(wins.get(id)).toBeGreaterThan(240);
      expect(wins.get(id)).toBeLessThan(360);
    }
  });

  it("verifies a real draw and catches a wrong seed, a changed list or a changed order", async () => {
    const seed = newSeed();
    const seedHash = await sha256Hex(seed);
    const entryIds = ids(12);
    const publishedOrder = await drawOrder(seed, entryIds);
    expect(await checkDraw({ seedHash, seed, entryIds, publishedOrder })).toEqual({ ok: true });

    expect(await checkDraw({ seedHash, seed: newSeed(), entryIds, publishedOrder })).toMatchObject({ ok: false });
    const swapped = [publishedOrder[1], publishedOrder[0], ...publishedOrder.slice(2)] as string[];
    expect(await checkDraw({ seedHash, seed, entryIds, publishedOrder: swapped })).toMatchObject({ ok: false });
    expect(await checkDraw({ seedHash, seed, entryIds: [...entryIds, "extra"], publishedOrder })).toMatchObject({
      ok: false,
    });
  });
});
