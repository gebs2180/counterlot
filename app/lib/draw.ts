/**
 * The verifiable random draw. Shared by the server (which runs the draw) and the browser (which lets anyone check
 * it), so it uses only Web Crypto.
 *
 * 1. When a drawing is created, the server picks a secret seed (32 random bytes, written as 64 hex characters) and
 *    publishes SHA-256 of that text: the commitment. Nobody can change the seed later without the hash changing.
 * 2. After entries close, the shop runs the draw and the seed is published.
 * 3. The confirmed entry ids are sorted in ASCII order and shuffled with a Fisher-Yates shuffle whose random numbers
 *    come only from the seed. The first `quantity` ids win; the rest are alternates, in order.
 *
 * Every entry counts once. There is no weight, bonus or second entry anywhere in this function, on purpose.
 */

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** A fresh secret seed: 32 random bytes as 64 lowercase hex characters. */
export function newSeed(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

export const SEED_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Unsigned 32-bit numbers drawn from the seed: block b is SHA-256 of the text `${seed}:${b}` (b = 0, 1, 2…), read as
 * eight big-endian 32-bit numbers in turn.
 */
function randomStream(seed: string) {
  let block = 0;
  let words: number[] = [];
  return async function next(): Promise<number> {
    if (words.length === 0) {
      const digest = new DataView(await crypto.subtle.digest("SHA-256", encoder.encode(`${seed}:${block}`)));
      block += 1;
      words = Array.from({ length: 8 }, (_, index) => digest.getUint32(index * 4, false));
    }
    return words.shift() as number;
  };
}

const TWO_POW_32 = 2 ** 32;

/**
 * The draw order for these entry ids. The input order doesn't matter: the ids are sorted first. For k from the last
 * position down to 1, take numbers from the stream until one is below the largest multiple of (k + 1) that fits in
 * 32 bits (so every j is equally likely), set j = number mod (k + 1), and swap positions k and j.
 */
export async function drawOrder(seed: string, entryIds: readonly string[]): Promise<string[]> {
  if (!SEED_PATTERN.test(seed)) throw new Error("The seed must be 64 lowercase hex characters");
  const order = [...entryIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (new Set(order).size !== order.length) throw new Error("Entry ids must be unique");
  const next = randomStream(seed);
  for (let k = order.length - 1; k > 0; k -= 1) {
    const range = k + 1;
    const limit = TWO_POW_32 - (TWO_POW_32 % range);
    let value = await next();
    while (value >= limit) value = await next();
    const j = value % range;
    [order[k], order[j]] = [order[j] as string, order[k] as string];
  }
  return order;
}

export type DrawCheck = { ok: true } | { ok: false; problem: string };

/**
 * What anyone can do with a results page: check the seed against the hash, then shuffle the entry ids with it and
 * compare with the order the server stored at the draw (`publishedOrder`). `entryIds` may come in any order (the
 * shuffle sorts them first); pass `entryCount`, the count recorded at the draw, to also check no entry is missing.
 */
export async function checkDraw(input: {
  seedHash: string;
  seed: string;
  entryIds: readonly string[];
  publishedOrder: readonly string[];
  entryCount?: number | null;
}): Promise<DrawCheck> {
  if ((await sha256Hex(input.seed)) !== input.seedHash) {
    return { ok: false, problem: "The seed doesn't match the hash published before the drawing opened." };
  }
  if (input.entryCount != null && input.entryCount !== input.publishedOrder.length) {
    return { ok: false, problem: "The order doesn't list every entry counted at the draw." };
  }
  const order = await drawOrder(input.seed, input.entryIds);
  const same = order.length === input.publishedOrder.length && order.every((id, i) => id === input.publishedOrder[i]);
  return same ? { ok: true } : { ok: false, problem: "Rerunning the shuffle gives a different order." };
}

/** The method, in words, for the results page and the official rules. */
export const DRAW_METHOD = [
  "When the drawing was created, Counterlot picked a secret seed (32 random bytes, written as 64 hex characters) and published the SHA-256 hash of that text.",
  "After entries closed, the seed was published. Anyone can check that SHA-256 of the seed matches the hash.",
  "Only confirmed entries count, one per email address. Their entry numbers are sorted in ASCII order.",
  "The sorted list is shuffled with a Fisher-Yates shuffle. Random numbers come from SHA-256 of the text seed:0, seed:1 and so on, each hash read as eight big-endian 32-bit numbers. For each position k from the last down to 1, numbers at or above the largest multiple of k+1 below 2^32 are skipped, and j = number mod (k+1) is swapped with k.",
  "The first entries in the shuffled list win, one per item available. The rest are alternates, in order.",
] as const;
