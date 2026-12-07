/** US states (and DC) for eligibility. */

export const US_STATES = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
} as const;

export type StateCode = keyof typeof US_STATES;

export const STATE_CODES = Object.keys(US_STATES) as StateCode[];

/**
 * Excluded from every drawing: these states require registration or a bond for some prize promotions (see
 * docs/research/counterlot-drawing-law.md in gebs2180/autonomy). A shop can exclude more, never fewer.
 */
export const ALWAYS_EXCLUDED: readonly StateCode[] = ["FL", "NY", "RI"];

export function isStateCode(value: string): value is StateCode {
  return Object.hasOwn(US_STATES, value);
}

/** The stored form: sorted codes joined by commas, always including ALWAYS_EXCLUDED. */
export function normalizeExcluded(codes: Iterable<string>): string {
  const set = new Set<StateCode>(ALWAYS_EXCLUDED);
  for (const code of codes) if (isStateCode(code)) set.add(code);
  return [...set].sort().join(",");
}

export function parseExcluded(stored: string): StateCode[] {
  return stored.split(",").filter(isStateCode);
}

export function isEligibleState(code: string, excluded: string): boolean {
  return isStateCode(code) && !ALWAYS_EXCLUDED.includes(code) && !parseExcluded(excluded).includes(code);
}

export function stateNames(codes: readonly StateCode[]): string {
  return codes.map((code) => US_STATES[code]).join(", ");
}
