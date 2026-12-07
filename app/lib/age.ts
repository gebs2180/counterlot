/** The neutral age gate: a date of birth, never a "Are you 18?" question. The date itself is never stored. */

/** Full years between a birth date and `today` (both as calendar dates), or null for an impossible date. */
export function ageOn(birth: { year: number; month: number; day: number }, today: Date): number | null {
  const { year, month, day } = birth;
  if (![year, month, day].every(Number.isInteger)) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  if (year < 1900 || date.getTime() > today.getTime()) return null;
  let age = today.getUTCFullYear() - year;
  const beforeBirthday =
    today.getUTCMonth() + 1 < month || (today.getUTCMonth() + 1 === month && today.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}
