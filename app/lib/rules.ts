/**
 * Official rules, generated per drawing from its frozen settings and its `rulesVersion` (new drawings get
 * RULES_VERSION in ./drawings.ts). If this text changes in substance, add a version next to the old one and keep the
 * old text for the drawings that used it, since rules can't change once a drawing opens.
 *
 * - Version 1: the sponsor starts the draw; entrants who aren't drawn get no email.
 * - Version 2: the draw runs by itself within minutes of close (or earlier when the sponsor starts it), and entrants
 *   who aren't drawn get an email with their place on the backup list (app/lib/jobs.server.ts runs both only for
 *   version 2 and later).
 * - Version 3: a win can be offered to an alternate only until RELEASE_DAYS_AFTER_PICKUP after pickup ends
 *   (releaseWin refuses later releases for every version: earlier versions say the sponsor "may" offer it, which
 *   stays true), so the deletion RETENTION_DAYS after pickup ends always holds.
 *
 * Built from the guardrails in gebs2180/autonomy docs/research/counterlot-drawing-law.md: the shop is the sponsor,
 * Counterlot the administrator; no purchase necessary; 18+; void in excluded states. Words: "drawing", never the
 * other words.
 */
import { DRAW_METHOD } from "./draw";
import {
  ALTERNATE_PICKUP_DAYS,
  MIN_AGE,
  PER_WINNER_LIMIT,
  PRICE_NOTE,
  RELEASE_DAYS_AFTER_PICKUP,
  RETENTION_DAYS,
} from "./drawings";
import { parseExcluded, stateNames } from "./states";
import { formatInZone } from "./zoned-time";

export interface RulesDrawing {
  productName: string;
  quantity: number;
  opensAt: Date;
  closesAt: Date;
  pickupStartsAt: Date;
  pickupEndsAt: Date;
  excludedStates: string;
  sponsorName: string;
  sponsorAddress: string;
  sponsorEmail: string;
  timeZone: string;
  seedHash: string;
  rulesVersion: number;
}

export interface RulesSection {
  heading: string;
  paragraphs: string[];
}

export function officialRules(d: RulesDrawing, urls: { entry: string; results: string; privacy: string }) {
  const when = (date: Date) => formatInZone(date, d.timeZone);
  const excluded = stateNames(parseExcluded(d.excludedStates));
  const sections: RulesSection[] = [
    {
      heading: "No purchase necessary",
      paragraphs: [
        "NO PURCHASE OR PAYMENT OF ANY KIND IS NECESSARY TO ENTER OR WIN. A PURCHASE WILL NOT IMPROVE YOUR CHANCES OF WINNING.",
        "Entry is free. No entry fee, deposit, card hold, purchase, membership or loyalty number is asked for or accepted, and there are no bonus or extra entries of any kind.",
      ],
    },
    {
      heading: "Sponsor and administrator",
      paragraphs: [
        `The sponsor is ${d.sponsorName}, ${d.sponsorAddress} (${d.sponsorEmail}). The sponsor sets the product, the quantity and the dates, sells the product and is responsible for this drawing.`,
        "Counterlot administers the drawing for the sponsor: it hosts the entry form, confirms entries, runs the random draw and emails the winners. Counterlot doesn't sell the product.",
      ],
    },
    {
      heading: "What a winner gets",
      paragraphs: [
        `Each winner gets the right to buy ${PER_WINNER_LIMIT} ${d.productName} from the sponsor. ${PRICE_NOTE}. There ${d.quantity === 1 ? "is 1 winner" : `are ${d.quantity} winners`}, one for each item available.`,
        "Winners don't have to buy. Nothing else is awarded. A win can't be transferred, sold, or exchanged for cash or another product.",
      ],
    },
    {
      heading: "Who can enter",
      paragraphs: [
        `Legal residents of the 50 United States and the District of Columbia who are ${MIN_AGE} or older when they enter.`,
        `Void in ${excluded}, and wherever else it is prohibited or restricted by law. Residents of those states can't enter.`,
        "Employees of the sponsor and the people who live with them can't enter.",
      ],
    },
    {
      heading: "Dates",
      paragraphs: [
        `Entries open ${when(d.opensAt)} and close ${when(d.closesAt)}. An entry counts only if it is confirmed through the emailed link before entries close.`,
      ],
    },
    {
      heading: "How to enter",
      paragraphs: [
        `Go to ${urls.entry}, give your email address, your name as it appears on your photo ID, your state of residence and your date of birth, then confirm your entry with the link we email you.`,
        "Limit: one entry per person and per email address. Entries made with more than one address, under a false name, or by automated means are void.",
      ],
    },
    {
      heading: "Odds",
      paragraphs: [
        `Every confirmed entry has the same chance. The odds of winning depend on how many eligible, confirmed entries there are: ${d.quantity} ${d.quantity === 1 ? "winner" : "winners"} out of all of them.`,
      ],
    },
    {
      heading: "How winners are picked",
      paragraphs: [
        d.rulesVersion >= 2
          ? "After entries close, a random draw runs that anyone can check afterwards. It runs by itself within minutes of the close, unless the sponsor starts it sooner:"
          : "After entries close, the sponsor starts a random draw that anyone can check afterwards:",
        ...DRAW_METHOD,
        `The hash for this drawing, published before it opened: ${d.seedHash}`,
        `Results, with the seed and every entry number in draw order (no names or email addresses): ${urls.results}`,
      ],
    },
    {
      heading: "How winners are told",
      paragraphs: [
        d.rulesVersion >= 2
          ? "Winners get an email at the address they entered with, shortly after the draw, with a pickup code and the pickup dates. Everyone else whose entry counted gets an email shortly after the draw with their place on the backup list, and can also check the results page with the entry number shown when they confirmed."
          : "Winners get an email at the address they entered with, shortly after the draw, with a pickup code and the pickup dates. Entrants who don't win get no email; they can check the results page with the entry number shown when they confirmed.",
      ],
    },
    {
      heading: "Pickup",
      paragraphs: [
        `Pick up at ${d.sponsorName}, ${d.sponsorAddress}, between ${when(d.pickupStartsAt)} and ${when(d.pickupEndsAt)}. Bring the pickup code and a photo ID showing the name you entered and that you are ${MIN_AGE} or older.`,
        d.rulesVersion >= 3
          ? `If a winner doesn't pick up in time, the sponsor may offer the item to the next alternate in draw order, who then has ${ALTERNATE_PICKUP_DAYS} days to pick up. This can repeat until the item is picked up, no alternates are left, or ${RELEASE_DAYS_AFTER_PICKUP} days have passed since pickup ended.`
          : `If a winner doesn't pick up in time, the sponsor may offer the item to the next alternate in draw order, who then has ${ALTERNATE_PICKUP_DAYS} days to pick up. This can repeat until the item is picked up or no alternates are left.`,
      ],
    },
    {
      heading: "Your information",
      paragraphs: [
        `Counterlot keeps your email address, name and state to run this drawing and the pickup, shares them with the sponsor for that purpose only, and deletes them ${RETENTION_DAYS} days after pickup ends. Your date of birth is checked but not kept. Details: ${urls.privacy}`,
      ],
    },
    {
      heading: "General",
      paragraphs: [
        "These rules can't change after entries open. The sponsor may disqualify an entry that breaks them. If the drawing can't run as planned because of something outside the sponsor's control, the sponsor may cancel it and say so on the entry page.",
        "By entering you agree to these rules and to the sponsor's decisions, which are final on everything these rules leave open.",
      ],
    },
  ];
  return { title: `Official rules: ${d.productName} release drawing by ${d.sponsorName}`, sections };
}
