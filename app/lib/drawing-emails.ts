/** Emails to entrants. Plain text first; the HTML says the same words. Always "drawing" (see drawing-rules.test.ts). */
import { PRICE_NOTE } from "./drawings";
import { type EmailContent, escapeHtml } from "./emails";
import { site } from "./site";

interface Block {
  heading: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  footer: string;
}

function render(subject: string, block: Block): EmailContent {
  const text = [
    ...block.paragraphs,
    ...(block.action ? [`${block.action.label}: ${block.action.url}`] : []),
    block.footer,
  ].join("\n\n");
  const p = (value: string) => `<p style="margin:0 0 16px;white-space:pre-line">${escapeHtml(value)}</p>`;
  const action = block.action
    ? `<p style="margin:0 0 16px"><a href="${escapeHtml(block.action.url)}" style="display:inline-block;background:#1f3a8a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">${escapeHtml(block.action.label)}</a></p>
      <p style="margin:0 0 16px;font-size:14px;word-break:break-all">${escapeHtml(block.action.url)}</p>`
    : "";
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f7f6f2;color:#1f1e1b;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:16px;line-height:1.5">
    <main style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px">
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escapeHtml(block.heading)}</h1>
      ${block.paragraphs.map(p).join("\n      ")}
      ${action}
      <p style="margin:0;font-size:14px;color:#55524a">${escapeHtml(block.footer)}</p>
    </main>
  </body>
</html>`;
  return { subject, text: `${text}\n`, html };
}

export function confirmEntryEmail(input: {
  shopName: string;
  productName: string;
  url: string;
  closesAt: string;
}): EmailContent {
  return render(`Confirm your entry: ${input.productName}`, {
    heading: "Confirm your entry",
    paragraphs: [
      `You asked to enter the release drawing for ${input.productName} at ${input.shopName}. You're not entered yet.`,
      `Open the link below, then press the "Confirm my entry" button on the page that opens. Your entry counts only after you press that button.`,
      `Do it before entries close (${input.closesAt}). The link works for 24 hours.`,
    ],
    action: { label: "Confirm my entry", url: input.url },
    footer: `If you didn't ask to enter, ignore this email and nothing happens. ${site.name} runs this drawing for ${input.shopName}. Entry is free.`,
  });
}

export interface PickupEmailInput {
  shopName: string;
  productName: string;
  pickupAddress: string;
  pickupCode: string;
  /** "Sat, Dec 20, 2026, 10:00 AM EST to Sun, Dec 28…" */
  pickupWindow: string;
  entryId: string;
  resultsUrl: string;
  alternate: boolean;
}

export function pickupEmail(input: PickupEmailInput): EmailContent {
  const lead = input.alternate
    ? `A win in the release drawing for ${input.productName} at ${input.shopName} wasn't picked up, and you were next on the alternates list. You can buy one at the counter.`
    : `You were drawn in the release drawing for ${input.productName} at ${input.shopName}. You can buy one at the counter.`;
  return render(`You were drawn: ${input.productName} at ${input.shopName}`, {
    heading: "You were drawn",
    paragraphs: [
      lead,
      `Your pickup code: ${input.pickupCode}`,
      `Pick up: ${input.pickupWindow}\nWhere: ${input.shopName}, ${input.pickupAddress}`,
      `Price: ${PRICE_NOTE.toLowerCase()}. Show this code and a photo ID with the name you entered. One per winner.`,
      `If you don't pick up in time, the shop may offer it to the next alternate.`,
      `Your entry number is ${input.entryId}. You can check the draw on its results page.`,
    ],
    action: { label: "See the draw results", url: input.resultsUrl },
    footer: `${site.name} runs this drawing for ${input.shopName}. Entry was free and you don't have to buy.`,
  });
}

/** To a newly invited shop: a link to set its password, so it never needs to find "Forgot password". */
export function shopWelcomeEmail(input: { shopName: string; url: string; days: number }): EmailContent {
  return render(`Welcome to ${site.name}: set your password`, {
    heading: `Welcome, ${input.shopName}`,
    paragraphs: [
      `${site.name} is ready for ${input.shopName}: run free release drawings, and winners pick up at your counter.`,
      `Set your password to sign in. The link works for ${input.days} days. After that, use "Forgot password" on the sign-in page.`,
      `Then accept the shop terms and create your first drawing.`,
    ],
    action: { label: "Set your password", url: input.url },
    footer: `You're getting this because ${site.name} set up an account for this address. If that's a mistake, ignore this email.`,
  });
}

/** To a shop after its drawing was drawn automatically at close. */
export function drawDoneEmail(input: {
  productName: string;
  winners: number;
  entries: number;
  emailFailed: boolean;
  url: string;
}): EmailContent {
  const counted = `${input.winners} ${input.winners === 1 ? "winner" : "winners"} from ${input.entries} ${input.entries === 1 ? "entry" : "entries"}`;
  return render(`Your drawing is done: ${input.productName}`, {
    heading: "Your drawing is done",
    paragraphs: [
      `Entries for ${input.productName} closed, and ${site.name} drew it: ${counted}.`,
      input.emailFailed
        ? "Some pickup emails didn't go out. Send them again from the drawing's page."
        : input.winners > 0
          ? "Winners have their pickup codes. Use the pickup counter page to check them in."
          : "Nobody was drawn, so there's nothing to pick up.",
    ],
    action: { label: "Open the drawing", url: input.url },
    footer: `The draw record is public on the drawing's results page.`,
  });
}

/** To a counted entrant who wasn't drawn: the outcome, and their place on the backup list. */
export function notDrawnEmail(input: {
  shopName: string;
  productName: string;
  backupPosition: number;
  entryId: string;
  resultsUrl: string;
}): EmailContent {
  return render(`Drawing results: ${input.productName} at ${input.shopName}`, {
    heading: "You weren't picked this time",
    paragraphs: [
      `Thanks for entering the release drawing for ${input.productName} at ${input.shopName}. You weren't picked this time.`,
      `You're #${input.backupPosition} on the backup list. If a winner doesn't pick up in time, the shop offers it to the next person on the list, and we'll email you if it's your turn.`,
      `Your entry number is ${input.entryId}. You can check the draw on its results page.`,
    ],
    action: { label: "See the draw results", url: input.resultsUrl },
    footer: `${site.name} runs this drawing for ${input.shopName}. You don't need to do anything.`,
  });
}
