import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import type { Tx } from "@/server/db";
import { appointments, messages, patients } from "@/server/db/schema";
import { can, grantOf } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import type { Actor } from "@/features/reminders/service";

export type LogRow = {
  id: string;
  kind: "reminder" | "followup";
  status: (typeof messages.$inferSelect)["status"];
  reason: string | null;
  patient: { nameAr: string; nameEn: string | null };
  visitAt: Date;
  at: Date;
};

/**
 * What happened to the automatic messages of the last 14 days (docs/WHATSAPP-AUTOMATION-PLAN.md §8.3). No text and no
 * phone number. Whoever may write to the appointment book sees it; doctors only their own patients' rows.
 */
export async function listDeliveryLog(tx: Tx, a: Actor, now = new Date()): Promise<LogRow[]> {
  const member = { id: a.memberId, role: a.role };
  const grant = grantOf(member, "appointments.view_book");
  // Reading only, so a read-only clinic and a view-only support visit may see it.
  if (!grant || !can(member, "appointments.view_book", { ownedByMember: grant.level === "own" }))
    throw new ForbiddenError();
  const since = new Date(now.getTime() - 14 * 86_400_000);
  const rows = await tx
    .select({
      id: messages.id,
      key: messages.templateKey,
      status: messages.status,
      errorCode: messages.errorCode,
      nameAr: patients.nameAr,
      nameEn: patients.nameEn,
      visitAt: appointments.startsAt,
      at: messages.updatedAt,
    })
    .from(messages)
    .innerJoin(appointments, eq(appointments.id, messages.appointmentId))
    .innerJoin(patients, eq(patients.id, messages.patientId))
    .where(
      and(
        gte(messages.createdAt, since),
        isNull(patients.deletedAt),
        // Automatic messages and the ones that fell back to staff; plain manual rows have their own lists.
        inArray(messages.status, [
          "scheduled",
          "sent",
          "delivered",
          "read",
          "failed",
          "skipped",
          "cancelled",
        ]),
        eq(messages.channel, "api"),
        grant.level === "own" ? eq(appointments.practitionerId, a.memberId) : undefined,
      ),
    )
    .orderBy(desc(messages.updatedAt))
    .limit(200);
  return rows.map((r) => ({
    id: r.id,
    kind: r.key === "visit_followup" ? "followup" : "reminder",
    status: r.status,
    reason: r.errorCode,
    patient: { nameAr: r.nameAr, nameEn: r.nameEn },
    visitAt: r.visitAt,
    at: r.at,
  }));
}
