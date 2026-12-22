import { and, asc, eq, gt, gte, inArray, isNull, lt, notInArray } from "drizzle-orm";
import { patientBalance } from "@/features/billing/service";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import { dayBounds } from "@/lib/tz";
import { audit } from "@/server/audit";
import type { Tx } from "@/server/db";
import { appointments, clinics, members, messages, patients, users } from "@/server/db/schema";
import { can, grantOf } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import { renderMessage, savedText, type MessageField } from "./custom-text";
import type { Actor } from "./service";

/**
 * The follow-up after a finished visit, sent by hand through WhatsApp like the reminders: thanks, the next booked
 * visit when there is one, and, only if staff tick it, what the patient still owes.
 */
export const FOLLOWUP_TEMPLATE_KEY = "visit_followup";

const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });

/** Same rule as reminders: may write to the appointment book; doctors (own scope) only for their own patients. */
function scope(a: Actor) {
  const grant = grantOf(asMember(a), "appointments.view_book");
  if (
    !grant ||
    !can(asMember(a), "appointments.view_book", { mode: "write", ownedByMember: grant.level === "own" })
  )
    throw new ForbiddenError();
  return grant.level === "own" ? a.memberId : null;
}

/** Who may put a patient's debt in a message: those who already work with prices or take payments. */
export const canAddAmount = (a: Actor) =>
  Boolean(grantOf(asMember(a), "payments.collect") || grantOf(asMember(a), "payments.discount"));

async function finished(tx: Tx, own: string | null, where: ReturnType<typeof and>) {
  return tx
    .select({
      appointmentId: appointments.id,
      patientId: patients.id,
      nameAr: patients.nameAr,
      nameEn: patients.nameEn,
      phone: patients.phone,
      startsAt: appointments.startsAt,
      doctorName: users.name,
    })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(members, eq(members.id, appointments.practitionerId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        where,
        eq(appointments.status, "completed"),
        isNull(appointments.deletedAt),
        isNull(patients.deletedAt),
        eq(patients.whatsappOptIn, true),
        own ? eq(appointments.practitionerId, own) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt));
}

export type FollowUpRow = {
  appointmentId: string;
  patient: { nameAr: string; nameEn: string | null };
  startsAt: Date;
  sent: boolean;
};

/** The day's finished visits of patients who agreed to WhatsApp messages. */
export async function listFollowUps(tx: Tx, a: Actor, dateKey: string): Promise<FollowUpRow[]> {
  const own = scope(a);
  const { start, end } = dayBounds(dateKey);
  const rows = await finished(
    tx,
    own,
    and(gte(appointments.startsAt, start), lt(appointments.startsAt, end)),
  );
  if (rows.length === 0) return [];
  const sent = await tx
    .select({ appointmentId: messages.appointmentId })
    .from(messages)
    .where(
      and(
        eq(messages.templateKey, FOLLOWUP_TEMPLATE_KEY),
        // Handled: sent by hand or by the app, or waiting to go out automatically. A message that fell back to the
        // manual list (or was cancelled or skipped) still needs staff.
        notInArray(messages.status, ["pending_manual", "cancelled", "skipped", "failed"]),
        inArray(
          messages.appointmentId,
          rows.map((r) => r.appointmentId),
        ),
      ),
    );
  const done = new Set(sent.map((s) => s.appointmentId));
  return rows.map((r) => ({
    appointmentId: r.appointmentId,
    patient: { nameAr: r.nameAr, nameEn: r.nameEn },
    startsAt: r.startsAt,
    sent: done.has(r.appointmentId),
  }));
}

export type FollowUpDraft = {
  phone: string;
  text: string;
  /** The line added when the amount is ticked; null when nothing is owed or the member doesn't handle money. */
  money: { line: string; amount: string } | null;
};

/** The message for one finished visit, in Arabic. `defaults` are the texts from messages/ar.json. */
export async function draftFollowUp(
  tx: Tx,
  a: Actor,
  appointmentId: string,
  defaults: Record<Exclude<MessageField, "reminderText">, string>,
  now = new Date(),
): Promise<FollowUpDraft | null> {
  const [visit] = await finished(tx, scope(a), eq(appointments.id, appointmentId));
  if (!visit) return null;
  const [clinic] = await tx
    .select({ nameAr: clinics.nameAr, settings: clinics.settings })
    .from(clinics)
    .where(eq(clinics.id, a.clinicId));
  const textOf = (f: keyof typeof defaults) => savedText(clinic.settings, f) ?? defaults[f];
  const [next] = await tx
    .select({ startsAt: appointments.startsAt, doctorName: users.name })
    .from(appointments)
    .innerJoin(members, eq(members.id, appointments.practitionerId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(appointments.patientId, visit.patientId),
        inArray(appointments.status, ["booked", "confirmed"]),
        eq(appointments.pendingApproval, false),
        isNull(appointments.deletedAt),
        gt(appointments.startsAt, now),
      ),
    )
    .orderBy(asc(appointments.startsAt))
    .limit(1);
  const lines = [
    renderMessage(textOf("followupText"), {
      patient: visit.nameAr,
      clinic: clinic.nameAr,
      doctor: visit.doctorName,
    }),
  ];
  if (next)
    lines.push(
      renderMessage(textOf("followupNextLine"), {
        date: formatDate(next.startsAt, "ar"),
        time: formatTime(next.startsAt, "ar", { suffix: true }),
        doctor: next.doctorName,
      }),
    );
  const owed = canAddAmount(a) ? await patientBalance(tx, visit.patientId) : 0;
  const amount = formatMoney(owed, "ar");
  return {
    phone: visit.phone,
    text: lines.join("\n"),
    money: owed > 0 ? { amount, line: renderMessage(textOf("followupMoneyLine"), { amount }) } : null,
  };
}

/** Staff say they sent it. One per visit; pressing again changes nothing. */
export async function markFollowUpSent(
  tx: Tx,
  a: Actor,
  appointmentId: string,
  now = new Date(),
): Promise<boolean> {
  const [visit] = await finished(tx, scope(a), eq(appointments.id, appointmentId));
  if (!visit) return false;
  const [row] = await tx
    .insert(messages)
    .values({
      clinicId: a.clinicId,
      appointmentId,
      patientId: visit.patientId,
      templateKey: FOLLOWUP_TEMPLATE_KEY,
      channel: "manual",
      status: "sent_manual",
      sentAt: now,
      sentBy: a.memberId,
    })
    .onConflictDoUpdate({
      target: [messages.appointmentId, messages.templateKey],
      // A follow-up that fell back to the manual list (or was cancelled or skipped) is now sent by hand.
      set: { channel: "manual", status: "sent_manual", sentAt: now, sentBy: a.memberId },
      setWhere: inArray(messages.status, ["pending_manual", "cancelled", "skipped", "failed"]),
    })
    .returning({ id: messages.id });
  if (row)
    await audit(tx, {
      clinicId: a.clinicId,
      actorUserId: a.userId,
      actorRole: a.role,
      action: "followup.sent_manual",
      entity: "message",
      entityId: row.id,
      patientId: visit.patientId,
    });
  return true;
}
