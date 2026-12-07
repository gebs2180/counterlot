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
