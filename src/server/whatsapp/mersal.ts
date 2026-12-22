import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getEnv } from "@/server/env";
import {
  ProviderError,
  type ProviderConnection,
  type ProviderEvent,
  type SendInput,
  type TemplateState,
  type WhatsAppProvider,
} from "./provider";

/**
 * Mersal (mersalapp.com), from its Developer Portal › API Documentation (read 2026-12-22). One call: send an approved
 * template, with the clinic's key in `X-API-KEY`. It documents no template submission (templates are made by hand in
 * the clinic's Mersal account, docs/RUNBOOK.md), no delivery reports, no replies and no message id.
 */
const BASE = "https://admin.mersalapp.com";
const TIMEOUT_MS = 10_000;
const answer = z.object({ isSuccessful: z.boolean() });

export class MersalProvider implements WhatsAppProvider {
  readonly name = "mersal" as const;

  /** Outside production nothing is sent unless an address is set on purpose: local and test data stay here. */
  get ready(): boolean {
    const env = getEnv();
    return env.NODE_ENV === "production" || env.MERSAL_API_BASE_URL !== undefined;
  }

  /**
   * Retried only when Mersal clearly did not take the message (429, 503). After a timeout or another failure it may
   * have been sent, and there is no id to check, so it goes to the staff's list instead of going out twice.
   */
  async sendTemplate(conn: ProviderConnection, input: SendInput): Promise<{ providerMessageId: string }> {
    // Read outside the `try`: a broken setting must not look like "no answer from Mersal".
    const base = getEnv().MERSAL_API_BASE_URL ?? BASE;
    let res: Response;
    try {
      res = await fetch(`${base}/api/MersalWhatsappApi/SendWhatsappMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-KEY": conn.apiKey },
        body: JSON.stringify({
          phoneNumber: input.to.replace(/^\+/, ""),
          templateName: input.templateName,
          languageCode: input.language,
          templateParameters: Object.fromEntries(input.variables.map((v, i) => [String(i + 1), v])),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ProviderError("no_answer", false);
    }
    if (res.status === 429 || res.status === 503) throw new ProviderError("busy", true);
    if (res.status === 401 || res.status === 403) throw new ProviderError("bad_key", false);
    // Mersal's error texts are not kept: they can carry the patient's number.
    const body = answer.safeParse(await res.json().catch(() => null));
    if (!res.ok || !body.success || !body.data.isSuccessful) throw new ProviderError("rejected", false);
    // Our own id: Mersal returns none.
    return { providerMessageId: `mersal-${randomUUID()}` };
  }

  /** Nothing to submit: the standard templates already exist in the clinic's Mersal account. */
  async submitTemplate(): Promise<TemplateState> {
    return { status: "approved" };
  }
  async templateStatus(): Promise<TemplateState> {
    return { status: "approved" };
  }
  /** No call to check a key with; a bad one shows on the first send. */
  async checkConnection(): Promise<{ ok: true }> {
    return { ok: true };
  }

  verifyWebhook(): boolean {
    return false;
  }
  parseWebhook(): ProviderEvent[] {
    return [];
  }
}
