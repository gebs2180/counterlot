/**
 * Invites a shop: creates its account and profile while public sign-up is off, or updates the profile of one that
 * exists. Zach runs it in his own shell. It asks no password: the shop sets its own at /forgot-password.
 *
 *   npm run shop:create -- --env preview       (or --env production, or --local)
 *
 * The SQL ends in "ON CONFLICT ... DO UPDATE" (the profile) and never changes an existing password.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import { wranglerTarget } from "./create-admin.ts";
import { isMain } from "./lib/is-main.ts";
import { buildShopSql, checkShopInput, type ShopInput } from "./lib/shop-sql.ts";

const STATE =
  /^(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])$/;

async function main(root: string, args: string[]): Promise<void> {
  const target = wranglerTarget(args);
  if (!target) throw new Error("Usage: npm run shop:create -- --env preview | --env production | --local");
  const wrangler = resolve(root, "node_modules/wrangler/bin/wrangler.js");
  if (!existsSync(wrangler)) throw new Error("Wrangler is not installed. Run npm install first.");

  // Lines are read through one iterator, so pasted or piped answers are never dropped between questions.
  const reader = createInterface({ input: process.stdin });
  const lines = reader[Symbol.asyncIterator]();
  const ask = async (question: string, fallback = "") => {
    process.stdout.write(question);
    const next = await lines.next();
    if (next.done) throw new Error("Input ended before every question was answered.");
    return next.value.trim() || fallback;
  };
  let input: ShopInput;
  try {
    const email = (await ask("Shop's sign-in email: ")).toLowerCase();
    input = {
      email,
      name: await ask("Shop name: "),
      city: await ask("City: "),
      state: (await ask("State (two letters, e.g. OH): ")).toUpperCase(),
      pickupAddress: await ask("Pickup street address (without city and state): "),
      contactEmail: (await ask(`Contact email for entrants [${email}]: `, email)).toLowerCase(),
      timeZone: await ask("Time zone [America/New_York]: ", "America/New_York"),
    };
  } finally {
    reader.close();
  }
  const problems = checkShopInput(input, (code) => STATE.test(code));
  if (problems.length > 0) throw new Error(problems.join("\n"));

  const dir = mkdtempSync(join(tmpdir(), "shop-"));
  const file = join(dir, "shop.sql");
  try {
    writeFileSync(file, buildShopSql({ ...input, now: Date.now() }), { encoding: "utf8", mode: 0o600 });
    const result = spawnSync(
      process.execPath,
      [wrangler, "d1", "execute", "DB", ...target, "--config", "wrangler.jsonc", "--file", file],
      { cwd: root, stdio: "inherit" },
    );
    if (result.status !== 0) throw new Error("wrangler d1 execute failed. Are the migrations applied?");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    `\nThe shop is ready. Ask them to set a password at /forgot-password with ${input.email}, then sign in. They accept the shop terms before their first drawing.`,
  );
}

if (isMain(import.meta.url)) {
  await main(process.cwd(), process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
