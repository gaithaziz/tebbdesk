import { eq } from "drizzle-orm";
import type { Db, Tx } from "@/server/db";
import { runAsTenant } from "@/server/db";
import { clinics, whatsappConnections } from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { decryptSecret, whatsappKey } from "@/server/secrets";
import { getProvider, type ProviderConnection, type WhatsAppProvider } from "@/server/whatsapp";

/** A clinic's way to send automatically, or why it can't (docs/WHATSAPP-AUTOMATION-PLAN.md §7.6). */
export type SendingState =
  | { active: true; provider: WhatsAppProvider; conn: ProviderConnection; connectionId: string }
  | { active: false; reason: "manual" | "no_key" | "connection_error" | "provider_not_ready" };

/**
 * Whether this clinic's messages go out through the provider right now. Anything short of "yes" means the manual lists
 * keep working, so a missing key, a stopped provider or the global switch never loses a reminder.
 */
export async function sendingState(
  tx: Tx,
  clinicId: string,
  providerFor: (name: "mersal" | "fake") => WhatsAppProvider = getProvider,
): Promise<SendingState> {
  const [clinic] = await tx
    .select({ mode: clinics.whatsappMode })
    .from(clinics)
    .where(eq(clinics.id, clinicId));
  if (!clinic || clinic.mode !== "automatic") return { active: false, reason: "manual" };
  const [row] = await tx.select().from(whatsappConnections).where(eq(whatsappConnections.clinicId, clinicId));
  if (!row) return { active: false, reason: "no_key" };
  if (row.status !== "connected") return { active: false, reason: "connection_error" };
  let provider: WhatsAppProvider;
  try {
    provider = providerFor(row.provider);
  } catch {
    return { active: false, reason: "provider_not_ready" };
  }
  if (!provider.ready) return { active: false, reason: "provider_not_ready" };
  const key = whatsappKey(getEnv());
  let apiKey: string;
  try {
    apiKey = decryptSecret(row.tokenEncrypted, key);
  } catch {
    return { active: false, reason: "connection_error" };
  }
  return { active: true, provider, conn: { apiKey, displayPhone: row.displayPhone }, connectionId: row.id };
}

/** The clinics that are in automatic mode (the planner and dispatcher visit only these). */
export async function automaticClinics(database: Db): Promise<string[]> {
  const rows = await database
    .select({ id: clinics.id })
    .from(clinics)
    .where(eq(clinics.whatsappMode, "automatic"));
  return rows.map((r) => r.id);
}

export { runAsTenant };
