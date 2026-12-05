/** Waitlist facts the page and the server share. */

/** Where deletion requests go. The address must receive mail before the page is launched. */
export const PRIVACY_EMAIL = "privacy@autoshed.app";

export const WAITLIST_LIMITS = { email: 254, shopName: 120, city: 80, lastRelease: 2000 } as const;

/** Hidden field that people never see. A value in it means a script filled in the form. */
export const HONEYPOT_FIELD = "hp_check";

/** The field Cloudflare's Turnstile widget adds to the form. */
export const TURNSTILE_FIELD = "cf-turnstile-response";
