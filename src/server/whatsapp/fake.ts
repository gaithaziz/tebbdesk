import { createHmac, timingSafeEqual } from "node:crypto";
import {
  ProviderError,
  type ProviderConnection,
  type ProviderEvent,
  type SendInput,
  type TemplateState,
  type WhatsAppProvider,
} from "./provider";

/**
 * An in-memory provider for tests and local development. Behaviour is scripted through `fake.script`, and everything it
 * was asked to do is in `fake.sent` / `fake.submitted`, so a test can say exactly what would have gone to WhatsApp.
 * It also speaks a simple webhook format (`{ events: ProviderEvent-like[] }`, HMAC in `x-fake-signature`).
 */
export const FAKE_WEBHOOK_SECRET = "fake-webhook-secret-for-tests";

export type FakeScript = {
  /** Called for every send; throw a ProviderError to simulate a failure. */
  onSend?: (input: SendInput, key: string) => void;
  /** What a template submission or status check answers. Default: approved at once. */
  templateState?: (name: string) => TemplateState;
  connection?: { ok: true } | { ok: false; reason: string };
};

export class FakeProvider implements WhatsAppProvider {
  readonly name = "fake" as const;
  readonly ready = true;
  sent: (SendInput & { key: string; providerMessageId: string })[] = [];
  submitted: { name: string; body: string; language: string }[] = [];
  script: FakeScript = {};
  private counter = 0;

  reset() {
    this.sent = [];
    this.submitted = [];
    this.script = {};
    this.counter = 0;
  }

  async sendTemplate(conn: ProviderConnection, input: SendInput) {
    this.script.onSend?.(input, conn.apiKey);
    const providerMessageId = `fake-${++this.counter}-${Math.random().toString(36).slice(2, 8)}`;
    this.sent.push({ ...input, key: conn.apiKey, providerMessageId });
    return { providerMessageId };
  }

  async submitTemplate(_conn: ProviderConnection, input: { name: string; language: string; body: string }) {
    this.submitted.push(input);
    return this.script.templateState?.(input.name) ?? ({ status: "approved" } as TemplateState);
  }

  async templateStatus(_conn: ProviderConnection, name: string) {
    return this.script.templateState?.(name) ?? ({ status: "approved" } as TemplateState);
  }

  async checkConnection() {
    return this.script.connection ?? { ok: true as const };
  }

  verifyWebhook(headers: Headers, rawBody: string) {
    const given = headers.get("x-fake-signature") ?? "";
    const expected = createHmac("sha256", FAKE_WEBHOOK_SECRET).update(rawBody).digest("hex");
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  parseWebhook(rawBody: string): ProviderEvent[] {
    const parsed = JSON.parse(rawBody) as { events?: (Omit<ProviderEvent, "at"> & { at?: string })[] };
    return (parsed.events ?? []).map(
      (e) => ({ ...e, ...("at" in e ? { at: new Date(e.at ?? Date.now()) } : {}) }) as ProviderEvent,
    );
  }
}

export function signFakeWebhook(rawBody: string): string {
  return createHmac("sha256", FAKE_WEBHOOK_SECRET).update(rawBody).digest("hex");
}

export { ProviderError };
