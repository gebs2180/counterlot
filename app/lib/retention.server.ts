/**
 * Deletes entrants' personal data RETENTION_DAYS after a drawing's pickup ends, run daily by the Cron Trigger in
 * wrangler.jsonc (workers/app.ts). What stays: entry ids and confirmation times (so anyone can still rerun the
 * published draw), win and pickup statuses, and the drawing's counts, seed and hash. What goes: email and its
 * normalized form, name, state, and the token and code hashes.
 *
 * releaseWin stops RELEASE_DAYS_AFTER_PICKUP after pickup ends, so every alternate's deadline is over well before
 * this runs and the promise ("RETENTION_DAYS after pickup ends") holds as written. The one exception is a release
 * made before that limit existed: a drawing waits while one of its wins is still open for pickup, so a code already
 * emailed keeps working until its deadline.
 */
import { and, eq, gt, isNull, lt } from "drizzle-orm";

import type { Database } from "../db/client.server";
import { drawing, entry } from "../db/schema";
import { DAY_MS, RETENTION_DAYS } from "./drawings";
import { log } from "./log.server";
import { deleteOldAttempts } from "./rate-limit.server";

export async function purgeExpiredEntrantData(db: Database, now = Date.now()): Promise<{ purged: string[] }> {
  const cutoff = new Date(now - RETENTION_DAYS * DAY_MS);
  const due = await db
    .select({ id: drawing.id })
    .from(drawing)
    .where(and(isNull(drawing.purgedAt), lt(drawing.pickupEndsAt, cutoff)));
  const purged: string[] = [];
  for (const { id } of due) {
    const open = await db
      .select({ id: entry.id })
      .from(entry)
      .where(and(eq(entry.drawingId, id), eq(entry.winStatus, "won"), gt(entry.pickupDeadline, new Date(now))))
      .limit(1);
    if (open.length > 0) {
      log.warn("retention.waiting_for_pickup", { drawingId: id });
      continue;
    }
    await db.batch([
      db
        .update(entry)
        .set({
          email: null,
          normalizedEmail: null,
          name: null,
          state: null,
          confirmTokenHash: null,
          confirmTokenExpiresAt: null,
          pickupCodeHash: null,
        })
        .where(eq(entry.drawingId, id)),
      // Entries that never counted have nothing left worth keeping.
      db.delete(entry).where(and(eq(entry.drawingId, id), isNull(entry.confirmedAt))),
      db
        .update(drawing)
        .set({ purgedAt: new Date(now) })
        .where(eq(drawing.id, id)),
    ]);
    purged.push(id);
  }
  log.info("retention.purged", { drawings: purged.length });
  return { purged };
}

/** The daily job: entrant data, plus rate-limit counters (the forms also clear these as they go). */
export async function runDailyJobs(db: Database, now = Date.now()): Promise<void> {
  await purgeExpiredEntrantData(db, now);
  await deleteOldAttempts(db, now);
}
