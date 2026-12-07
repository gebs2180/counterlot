/**
 * Dates in a shop's time zone. Shops type local times (`<input type="datetime-local">`); the database keeps UTC.
 * Uses Intl only, so it runs on the server and in the browser.
 */

const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value.length > 0;
  } catch {
    return false;
  }
}

/** Minutes the zone is ahead of UTC at this instant. */
function offsetMinutes(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60_000);
}

/** "2026-12-20T18:00" in `timeZone` as a Date, or null if the text isn't a valid local time. */
export function parseLocalTime(value: string, timeZone: string): Date | null {
  const match = LOCAL_PATTERN.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number) as [number, number, number, number, number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) return null;
  // Two passes settle daylight saving changes.
  let instant = wall - offsetMinutes(wall, timeZone) * 60_000;
  instant = wall - offsetMinutes(instant, timeZone) * 60_000;
  return new Date(instant);
}

/** The wall-clock time in `timeZone` at this instant, as a Date whose UTC fields read as that local time. */
export function wallTime(instant: Date | number, timeZone: string): Date {
  const time = typeof instant === "number" ? instant : instant.getTime();
  return new Date(time + offsetMinutes(time, timeZone) * 60_000);
}

/** The value for a datetime-local input: the instant as wall time in `timeZone`. */
export function toLocalInput(date: Date, timeZone: string): string {
  return wallTime(date, timeZone).toISOString().slice(0, 16);
}

/** "Sat, Dec 20, 2026, 6:00 PM EST". */
export function formatInZone(date: Date | number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}
