import type { Db } from "@/server/db";
import { runAsTenant } from "@/server/db";
import { getProvider, type WhatsAppProvider } from "@/server/whatsapp";
import { automaticClinics, sendingState } from "./connection";
import { dispatchClinic } from "./dispatcher";
import { planClinic, releaseToManual } from "./planner";

const HOUR = 3_600_000;
/** An automatic clinic that can't send hands visits starting within this long to its manual list. */
export const MANUAL_HANDOFF_HOURS = 26;

/**
 * The job body, every minute: for each clinic in automatic mode, plan and send if it can; if it can't, give the nearby
 * visits to the manual list (docs/WHATSAPP-AUTOMATION-PLAN.md §7.6). One clinic failing never stops the others.
 */
export async function runMessagingTick(
  database: Db,
  now = new Date(),
  providerFor: (name: "mersal" | "fake") => WhatsAppProvider = getProvider,
  onError: (error: unknown, clinicId: string) => void = () => {},
): Promise<{ clinics: number; sent: number }> {
  let sent = 0;
  const ids = await automaticClinics(database);
  for (const clinicId of ids) {
    try {
      sent += await runAsTenant(database, clinicId, async (tx) => {
        const state = await sendingState(tx, clinicId, providerFor);
        if (!state.active) {
          await releaseToManual(tx, new Date(now.getTime() + MANUAL_HANDOFF_HOURS * HOUR));
          return 0;
        }
        await planClinic(tx, clinicId, now);
        const result = await dispatchClinic(tx, clinicId, state.provider, state.conn, now);
        return result.sent;
      });
    } catch (error) {
      onError(error, clinicId);
    }
  }
  return { clinics: ids.length, sent };
}
