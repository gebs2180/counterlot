/**
 * Outgoing email behind a small interface.
 *
 * - With RESEND_API_KEY set: sends through the Resend HTTP API.
 * - Without it (local development only; config validation requires the key elsewhere): logs the message, links
 *   included, so you can click verification and reset links from the terminal.
 *
 * Every message carries `Reply-To: SUPPORT_EMAIL` when it is set: mail comes from a noreply address, and a reply
 * to that is dropped. Request code sends through `getMailer` (app/lib/mailer.server.ts), which also counts sends and
 * alerts on failures.
 */
import type { AppConfig } from "./config.server";
import { log } from "./log.server";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Resend skips a second send with the same key within 24 hours. */
  idempotencyKey?: string;
}

export interface Mailer {
  send(message: EmailMessage): Promise<void>;
  /** Up to BATCH_LIMIT messages in one call: all are accepted or none. */
  sendBatch(messages: readonly Omit<EmailMessage, "idempotencyKey">[], idempotencyKey?: string): Promise<void>;
}

/** Resend's batch endpoint takes at most 100 emails per call. */
export const BATCH_LIMIT = 100;

export class EmailSendError extends Error {
  override name = "EmailSendError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const RESEND_BATCH_ENDPOINT = "https://api.resend.com/emails/batch";

export function createResendMailer(options: {
  apiKey: string;
  from: string;
  userAgent: string;
  /** Where replies go. Without it, replies go to `from`. */
  replyTo?: string;
  fetch?: typeof fetch;
}): Mailer {
  const doFetch = options.fetch ?? fetch;
  async function post(url: string, body: unknown, idempotencyKey: string | undefined): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
      // Resend rejects requests without a User-Agent (403).
      "User-Agent": options.userAgent,
    };
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const response = await doFetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      // The body explains the failure (bad sender domain, rate limit...). It never echoes the API key.
      const detail = (await response.text()).slice(0, 500);
      throw new EmailSendError(`Resend responded ${response.status}: ${detail}`, response.status);
    }
    return response;
  }
  const payload = (message: Omit<EmailMessage, "idempotencyKey">) => ({
    from: options.from,
    to: [message.to],
    ...(options.replyTo ? { reply_to: [options.replyTo] } : {}),
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
  return {
    async send(message) {
      const response = await post(RESEND_ENDPOINT, payload(message), message.idempotencyKey);
      const result = await response.json<{ id?: string }>();
      log.info("email.sent", { provider: "resend", emailId: result.id, subject: message.subject });
    },
    async sendBatch(messages, idempotencyKey) {
      if (messages.length === 0) return;
      if (messages.length > BATCH_LIMIT) throw new Error(`At most ${BATCH_LIMIT} emails per batch`);
      await post(RESEND_BATCH_ENDPOINT, messages.map(payload), idempotencyKey);
      log.info("email.sent_batch", { provider: "resend", count: messages.length });
    },
  };
}

export function createConsoleMailer(options: { replyTo?: string } = {}): Mailer {
  const send = (message: Omit<EmailMessage, "idempotencyKey">) => {
    log.info("email.console", {
      note: "RESEND_API_KEY is not set, so this email was logged instead of sent",
      to: message.to,
      replyTo: options.replyTo,
      subject: message.subject,
      body: message.text,
    });
    return Promise.resolve();
  };
  return {
    send,
    async sendBatch(messages) {
      for (const message of messages) await send(message);
    },
  };
}

export function createMailer(config: AppConfig, appName: string): Mailer {
  if (config.resendApiKey) {
    return createResendMailer({
      apiKey: config.resendApiKey,
      from: config.emailFrom,
      replyTo: config.supportEmail,
      userAgent: `${appName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/1.0`,
    });
  }
  if (config.appEnv !== "local") {
    // parseConfig already refuses this; keep the guard so console mail (which logs links) never runs deployed.
    throw new Error("RESEND_API_KEY is required outside local development");
  }
  return createConsoleMailer({ replyTo: config.supportEmail });
}
