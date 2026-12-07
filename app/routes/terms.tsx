/**
 * Platform terms for shops (version TERMS_VERSION). A shop accepts them on /shop before its first drawing. If the
 * terms change in substance, bump TERMS_VERSION: every shop then accepts again before its next drawing.
 */
import { TextLink } from "~/components/text-link";
import {
  ALTERNATE_PICKUP_DAYS,
  MIN_AGE,
  PRICE_NOTE,
  RELEASE_DAYS_AFTER_PICKUP,
  RETENTION_DAYS,
  TERMS_VERSION,
} from "~/lib/drawings";
import { site } from "~/lib/site";
import { ALWAYS_EXCLUDED, stateNames } from "~/lib/states";
import { PRIVACY_EMAIL } from "~/lib/waitlist";

import type { Route } from "./+types/terms";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Shop terms · ${site.name}` }];
}

const SECTIONS: { heading: string; paragraphs: string[] }[] = [
  {
    heading: `What ${site.name} does`,
    paragraphs: [
      `${site.name} is a tool that lets a shop run a free release drawing: it hosts the entry page and the official rules, confirms entries, runs a random draw anyone can check, emails winners a pickup code and gives you a counter page to check codes. ${site.name} administers your drawings. It doesn't sell your product and isn't a party to your sales.`,
    ],
  },
  {
    heading: "You are the sponsor",
    paragraphs: [
      "Each drawing is yours. You choose the product, the quantity and the dates, you sell to the winners, and you are responsible for the drawing, the product and the pickup, including following the laws that apply to you.",
      "You honor the draw: you offer the product to the winners and then the alternates in the published order, and you don't pick buyers any other way for the stock in the drawing.",
    ],
  },
  {
    heading: "Entry is always free",
    paragraphs: [
      "You must not charge for entry, or ask for a deposit, a card hold, a purchase, a membership, a loyalty number or anything else of value to enter, and you must not give extra or bonus entries for any reason. This applies inside and outside " +
        `${site.name}, in your shop and online.`,
      `Winners pay only your normal posted price, at pickup: no markup, drawing fee or bundle. ${PRICE_NOTE}.`,
      `Every drawing is limited to entrants ${MIN_AGE} or older and excludes residents of ${stateNames(ALWAYS_EXCLUDED)}. You may exclude more states, not fewer.`,
    ],
  },
  {
    heading: "Pickup",
    paragraphs: [
      `At pickup, check the winner's code on the counter page and a photo ID showing the entered name and age ${MIN_AGE} or older. After a win's pickup deadline, and until ${RELEASE_DAYS_AFTER_PICKUP} days after pickup ends, you may release it; the next alternate then has ${ALTERNATE_PICKUP_DAYS} days.`,
    ],
  },
  {
    heading: "Entrants' information",
    paragraphs: [
      `Use entrants' names, email addresses and states only to run the drawing and the pickup. Don't add them to a mailing list or share them. ${site.name} deletes them ${RETENTION_DAYS} days after pickup ends; delete your own copies (such as the CSV) by then too.`,
    ],
  },
  {
    heading: "Responsibility",
    paragraphs: [
      `You agree to defend and indemnify ${site.name} and the people who run it against claims, losses and costs (including reasonable legal fees) that arise from your drawings, your products or sales, or your breaking these terms.`,
      `${site.name} is provided as it is, without warranties. To the extent the law allows, ${site.name} isn't liable for indirect or consequential losses, and its total liability to you is limited to what you paid it in the 12 months before the claim.`,
    ],
  },
  {
    heading: "Price, changes and ending",
    paragraphs: [
      "The planned price is $9.99 a month for your shop, with your first drawing free. Nothing is charged today, and you'll be told before anything is.",
      `${site.name} may suspend a shop that breaks these terms, and may change them; you accept the new version before your next drawing. A drawing that has opened keeps its rules.`,
    ],
  },
  {
    heading: "Contact",
    paragraphs: [`Questions about these terms or entrants' data: ${PRIVACY_EMAIL}.`],
  },
];

export default function Terms() {
  return (
    <article className="flex max-w-2xl flex-col gap-6 py-10 sm:py-14">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Shop terms</h1>
        <p className="text-sm text-muted-foreground">
          Version {TERMS_VERSION}. For shops that run drawings on {site.name}.
        </p>
      </header>
      <ol className="flex list-decimal flex-col gap-6 pl-6">
        {SECTIONS.map((section) => (
          <li key={section.heading} className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </li>
        ))}
      </ol>
      <p className="text-sm">
        <TextLink to="/shop">Back to your drawings</TextLink>
      </p>
    </article>
  );
}
