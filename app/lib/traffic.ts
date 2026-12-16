/**
 * Where a visitor came from, taken from `?utm_source=`. Only the sources the demand test compares are kept by name;
 * anything else is "other", so a visitor can't make up rows in the counts.
 * `direct-note`, `host`, `group`, `intro` and `social` are the channels of the lab's tracked links
 * (`autoshed.app/go/<channel>/<campaign>`, decision G10 in gebs2180/autonomy), which redirect here with `utm_source`.
 */
export const TRAFFIC_SOURCES = ["ads", "direct-note", "host", "group", "intro", "social", "none", "other"] as const;
export type TrafficSource = (typeof TRAFFIC_SOURCES)[number];

export function trafficSource(value: string | null | undefined): TrafficSource {
  const source = value?.trim().toLowerCase();
  if (!source) return "none";
  return TRAFFIC_SOURCES.find((known) => known === source) ?? "other";
}
