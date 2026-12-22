/**
 * The one door to a WhatsApp provider (docs/WHATSAPP-AUTOMATION-PLAN.md §6). The app speaks this interface; Mersal is
 * the first implementation and a fake serves tests. Nothing outside this folder knows a provider's wire format.
 */

export type ProviderName = "mersal" | "fake";

/** What the provider needs to act for one clinic. The key is decrypted just before the call and never logged. */
export type ProviderConnection = { apiKey: string; displayPhone: string | null };

export type SendInput = {
  /** E.164, with the plus. */
  to: string;
  templateName: string;
  language: string;
  variables: string[];
};

/** `retryable`: a timeout, a 429 or a 5xx, try again later. Otherwise the message can never be sent as it is. */
export class ProviderError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code);
    this.name = "ProviderError";
  }
}

export type TemplateState = { status: "pending" | "approved" | "rejected"; reason?: string };

export type ProviderEvent =
  | {
      type: "status";
      eventId: string;
      messageId: string;
      status: "sent" | "delivered" | "read" | "failed";
      at: Date;
      errorCode?: string;
    }
  | { type: "button"; eventId: string; messageId: string; action: "confirm" | "cancel" | "reschedule" }
  | {
      type: "template";
      eventId: string;
      templateName: string;
      status: "approved" | "rejected";
      reason?: string;
    }
  | { type: "opt_out"; eventId: string; messageId: string };

export interface WhatsAppProvider {
  readonly name: ProviderName;
  /** False until the real calls exist: the app then keeps clinics on the manual list instead of pretending to send. */
  readonly ready: boolean;
  sendTemplate(conn: ProviderConnection, input: SendInput): Promise<{ providerMessageId: string }>;
  submitTemplate(
    conn: ProviderConnection,
    input: { name: string; language: string; body: string },
  ): Promise<TemplateState>;
  templateStatus(conn: ProviderConnection, name: string): Promise<TemplateState>;
  checkConnection(conn: ProviderConnection): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** True only when the call really came from the provider (signature over the raw body). */
  verifyWebhook(headers: Headers, rawBody: string): boolean;
  parseWebhook(rawBody: string): ProviderEvent[];
}
