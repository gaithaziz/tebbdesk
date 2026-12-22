import { and, eq } from "drizzle-orm";
import { nextStatus } from "@/features/appointments/state";
import type { Db } from "@/server/db";
import { runAsTenant } from "@/server/db";
import {
  appointments,
  auditLog,
  messages,
  patients,
  providerEvents,
  providerMessageRoutes,
} from "@/server/db/schema";
import type { ProviderEvent, ProviderName } from "@/server/whatsapp";

const RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3 };

/**
 * Applies what the provider reports (docs/WHATSAPP-AUTOMATION-PLAN.md §7.3). Each event is claimed once by its id, so a
 * repeat does nothing; the clinic is found from the message's route, then everything runs in that clinic's own scope.
 * Delivery states only move forward; a patient's button acts only if the visit is still in a state it allows.
 */
export async function handleProviderEvents(
  database: Db,
  provider: ProviderName,
  events: ProviderEvent[],
  now = new Date(),
): Promise<number> {
  let applied = 0;
  for (const event of events) {
    const claimed = await database
      .insert(providerEvents)
      .values({ provider, eventId: event.eventId })
      .onConflictDoNothing()
      .returning({ id: providerEvents.eventId });
    if (claimed.length === 0) continue;

    // Template decisions carry no clinic; the per-minute job asks the provider about waiting templates instead.
    if (event.type === "template") continue;

    const [route] = await database
      .select({ clinicId: providerMessageRoutes.clinicId })
      .from(providerMessageRoutes)
      .where(
        and(
          eq(providerMessageRoutes.provider, provider),
          eq(providerMessageRoutes.providerMessageId, event.messageId),
        ),
      );
    if (!route) continue;

    const done = await runAsTenant(database, route.clinicId, async (tx) => {
      const [msg] = await tx.select().from(messages).where(eq(messages.metaMessageId, event.messageId));
      if (!msg) return false;

      if (event.type === "status") {
        if (event.status === "failed") {
          if ((RANK[msg.status] ?? 0) >= 2 || !(msg.status in RANK)) return false; // already delivered, or not ours
          await tx
            .update(messages)
            .set({ status: "failed", errorCode: event.errorCode ?? "failed" })
            .where(eq(messages.id, msg.id));
          return true;
        }
        const next = RANK[event.status];
        if (!(msg.status in RANK) || next <= RANK[msg.status]) return false; // never backwards
        await tx
          .update(messages)
          .set({
            status: event.status,
            ...(event.status === "delivered" ? { deliveredAt: event.at } : {}),
            ...(event.status === "read"
              ? { readAt: event.at, deliveredAt: msg.deliveredAt ?? event.at }
              : {}),
          })
          .where(eq(messages.id, msg.id));
        return true;
      }

      if (event.type === "opt_out") {
        await tx.update(patients).set({ whatsappOptIn: false }).where(eq(patients.id, msg.patientId));
        await tx.insert(auditLog).values({
          clinicId: route.clinicId,
          actorUserId: null,
          actorRole: "public",
          action: "patient.whatsapp_opt_out",
          entity: "patient",
          entityId: msg.patientId,
          patientId: msg.patientId,
        });
        return true;
      }

      // A button on a reminder: acts on the visit the message was about, if it is still in a state that allows it.
      if (!msg.appointmentId) return false;
      const [appt] = await tx.select().from(appointments).where(eq(appointments.id, msg.appointmentId));
      if (!appt || appt.deletedAt) return false;
      const audit = (action: string) =>
        tx.insert(auditLog).values({
          clinicId: route.clinicId,
          actorUserId: null,
          actorRole: "public",
          action,
          entity: "appointment",
          entityId: appt.id,
          patientId: appt.patientId,
        });
      if (event.action === "confirm") {
        const next = nextStatus(appt.status, "confirm");
        if (!next || appt.pendingApproval) return false;
        await tx
          .update(appointments)
          .set({ status: next, confirmedAt: now })
          .where(eq(appointments.id, appt.id));
        await audit("appointment.whatsapp_confirm");
        return true;
      }
      if (event.action === "cancel") {
        if (appt.status !== "booked" && appt.status !== "confirmed") return false;
        await tx
          .update(appointments)
          .set({ status: "cancelled", pendingApproval: false })
          .where(eq(appointments.id, appt.id));
        await audit("appointment.whatsapp_cancel");
        return true;
      }
      // Reschedule: nothing moves by itself; reception sees the request in the delivery log.
      await tx.update(messages).set({ errorCode: "reschedule_requested" }).where(eq(messages.id, msg.id));
      await audit("appointment.whatsapp_reschedule_request");
      return true;
    });
    if (done) applied++;
  }
  return applied;
}
