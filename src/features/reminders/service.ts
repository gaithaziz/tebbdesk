import { and, or, asc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { audit } from "@/server/audit";
import type { Db, Tx } from "@/server/db";
import { runAsTenant } from "@/server/db";
import {
  appointments,
  branches,
  clinics,
  members,
  messages,
  patients,
  services,
  users,
} from "@/server/db/schema";
import { addDays, dayBounds } from "@/lib/tz";
import { sendingState } from "@/features/messaging/connection";
import { manualDaysAhead, readMessaging } from "@/features/messaging/settings";
import { can, grantOf } from "@/server/permissions/can";
import type { RoleKey } from "@/server/permissions/matrix";
import { validateMessageText, type MessageField, type ReminderTextError } from "./custom-text";
import { REMINDER_TEMPLATE_KEY } from "./template";

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

import { ForbiddenError } from "@/server/permissions/errors";

export { ForbiddenError };

const eligible = () =>
  and(
    eq(appointments.pendingApproval, false),
    isNull(appointments.deletedAt),
    isNull(patients.deletedAt),
    inArray(appointments.status, ["booked", "confirmed"]),
    eq(appointments.reminderOptIn, true),
    eq(patients.whatsappOptIn, true),
  );
const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });

/**
 * Creates a `pending_manual` reminder for every active appointment on `dateKey` whose patient agreed to
 * WhatsApp messages. Idempotent (one per appointment and template), so the daily job and a page
 * load can both call it. Needs no actor: it is system work, scoped to the transaction's clinic.
 */
export async function ensureReminders(tx: Tx, clinicId: string, dateKey: string): Promise<number> {
  const { start, end } = dayBounds(dateKey);
  const due = await tx
    .select({ appointmentId: appointments.id, patientId: appointments.patientId })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .where(and(eligible(), gte(appointments.startsAt, start), lt(appointments.startsAt, end)));
  if (due.length === 0) return 0;
  const inserted = await tx
    .insert(messages)
    .values(
      due.map((d) => ({
        clinicId,
        appointmentId: d.appointmentId,
        patientId: d.patientId,
        templateKey: REMINDER_TEMPLATE_KEY,
        channel: "manual" as const,
        status: "pending_manual" as const,
      })),
    )
    .onConflictDoNothing({ target: [messages.appointmentId, messages.templateKey] })
    .returning({ id: messages.id });
  return inserted.length;
}

/**
 * The daily job body (16:00 Amman): every clinic that may still send reminders gets its manual list built for the day
 * its "days before" choice points at. A clinic whose automatic sending is working has no manual list, and one that
 * switched reminders off gets none (docs/WHATSAPP-AUTOMATION-PLAN.md D9).
 */
export async function buildRemindersForAllClinics(database: Db, today: string): Promise<number> {
  const open = await database
    .select({ id: clinics.id })
    .from(clinics)
    .where(inArray(clinics.status, ["trial", "active", "past_due"])); // read_only and later pause reminders
  let created = 0;
  for (const c of open) {
    created += await runAsTenant(database, c.id, async (tx) => {
      const [row] = await tx.select({ settings: clinics.settings }).from(clinics).where(eq(clinics.id, c.id));
      const m = readMessaging(row?.settings);
      if (!m.reminder.enabled) return 0;
      if ((await sendingState(tx, c.id)).active) return 0;
      return ensureReminders(tx, c.id, addDays(today, manualDaysAhead(m)));
    });
  }
  return created;
}

/**
 * The day whose visits the manual reminder list shows for this clinic, or null when it has no manual list: reminders are
 * switched off, or automatic sending is working. Follows the owner's "days before" choice.
 */
export async function manualListDay(tx: Tx, clinicId: string, today: string): Promise<string | null> {
  const [row] = await tx.select({ settings: clinics.settings }).from(clinics).where(eq(clinics.id, clinicId));
  const m = readMessaging(row?.settings);
  if (!m.reminder.enabled) return null;
  if ((await sendingState(tx, clinicId)).active) return null;
  return addDays(today, manualDaysAhead(m));
}

export type ReminderRow = {
  branchName: string;
  id: string;
  status: (typeof messages.$inferSelect)["status"];
  appointmentStatus: (typeof appointments.$inferSelect)["status"];
  startsAt: Date;
  patient: { id: string; nameAr: string; nameEn: string | null; phone: string };
  doctorName: string;
  serviceName: string;
};

/**
 * Reminders for one day, soonest first. Needs `appointments.view_book` for write; doctors (own scope)
 * only see their own appointments' reminders.
 */
export async function listReminders(tx: Tx, a: Actor, dateKey: string): Promise<ReminderRow[]> {
  const grant = grantOf(asMember(a), "appointments.view_book");
  if (
    !grant ||
    !can(asMember(a), "appointments.view_book", { mode: "write", ownedByMember: grant.level === "own" })
  ) {
    throw new ForbiddenError();
  }
  const { start, end } = dayBounds(dateKey);
  const rows = await tx
    .select({
      id: messages.id,
      status: messages.status,
      branchName: branches.name,
      appointmentStatus: appointments.status,
      startsAt: appointments.startsAt,
      practitionerId: appointments.practitionerId,
      patientId: patients.id,
      nameAr: patients.nameAr,
      nameEn: patients.nameEn,
      phone: patients.phone,
      doctorName: users.name,
      serviceName: services.nameAr,
    })
    .from(messages)
    .innerJoin(appointments, eq(appointments.id, messages.appointmentId))
    .innerJoin(patients, eq(patients.id, messages.patientId))
    .innerJoin(branches, eq(branches.id, appointments.branchId))
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .innerJoin(members, eq(members.id, appointments.practitionerId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(messages.templateKey, REMINDER_TEMPLATE_KEY),
        eq(appointments.patientId, messages.patientId),
        isNull(patients.deletedAt),
        eq(messages.channel, "manual"),
        or(eq(messages.status, "sent_manual"), and(eq(messages.status, "pending_manual"), eligible())),
        gte(appointments.startsAt, start),
        lt(appointments.startsAt, end),
        grant.level === "own" ? eq(appointments.practitionerId, a.memberId) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt));
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    branchName: r.branchName,
    appointmentStatus: r.appointmentStatus,
    startsAt: r.startsAt,
    patient: { id: r.patientId, nameAr: r.nameAr, nameEn: r.nameEn, phone: r.phone },
    doctorName: r.doctorName,
    serviceName: r.serviceName,
  }));
}

export type MarkResult = { ok: true } | { ok: false; error: "not_found" };

/** Explicit staff confirmation only. Lock eligibility through the write and audit. */
export async function markSentManual(
  tx: Tx,
  a: Actor,
  messageId: string,
  expectedStart: Date,
  now = new Date(),
): Promise<MarkResult> {
  const [row] = await tx
    .select({
      status: messages.status,
      patientId: messages.patientId,
      practitionerId: appointments.practitionerId,
    })
    .from(messages)
    .innerJoin(appointments, eq(appointments.id, messages.appointmentId))
    .innerJoin(patients, eq(patients.id, messages.patientId))
    .where(
      and(
        eq(messages.id, messageId),
        eq(appointments.patientId, messages.patientId),
        eq(messages.templateKey, REMINDER_TEMPLATE_KEY),
        eq(messages.channel, "manual"),
        eq(appointments.startsAt, expectedStart),
        eligible(),
      ),
    )
    .for("update");
  if (!row) return { ok: false, error: "not_found" };
  if (
    !can(asMember(a), "appointments.view_book", {
      mode: "write",
      ownedByMember: row.practitionerId === a.memberId,
    })
  ) {
    throw new ForbiddenError();
  }
  if (row.status === "sent_manual") return { ok: true };
  if (row.status !== "pending_manual") return { ok: false, error: "not_found" };
  await tx
    .update(messages)
    .set({ status: "sent_manual", sentAt: now, sentBy: a.memberId })
    .where(and(eq(messages.id, messageId), eq(messages.status, "pending_manual")));
  await audit(tx, {
    clinicId: a.clinicId,
    actorUserId: a.userId,
    actorRole: a.role,
    action: "reminder.sent_manual",
    entity: "message",
    entityId: messageId,
    patientId: row.patientId,
  });
  return { ok: true };
}

/**
 * Saves (or, with an empty text, clears) one of the clinic's texts for messages sent by hand. Needs
 * `messages.templates`, and only while the clinic sends by hand: once sending is automatic the platform admin alone
 * writes them. Changes that one setting in place; audited with the text's name, never the text.
 */
export async function saveMessageText(
  tx: Tx,
  actor: Actor,
  field: MessageField,
  text: string,
): Promise<{ ok: true } | { ok: false; error: ReminderTextError }> {
  if (!can({ id: actor.memberId, role: actor.role }, "messages.templates", { mode: "write" }))
    throw new ForbiddenError();
  // Locked, so a switch to automatic sending or a timing save at the same moment is not overtaken.
  const [clinic] = await tx
    .select({ mode: clinics.whatsappMode, settings: clinics.settings })
    .from(clinics)
    .where(eq(clinics.id, actor.clinicId))
    .for("update");
  if (!clinic || clinic.mode === "automatic") throw new ForbiddenError();
  const trimmed = text.trim();
  if (trimmed) {
    const check = validateMessageText(field, trimmed);
    if (!check.ok) return check;
  }
  const rest = { ...((clinic.settings ?? {}) as Record<string, unknown>) };
  delete rest[field];
  await tx
    .update(clinics)
    .set({ settings: trimmed ? { ...rest, [field]: trimmed } : rest })
    .where(eq(clinics.id, actor.clinicId));
  await audit(tx, {
    clinicId: actor.clinicId,
    actorUserId: actor.userId,
    actorRole: actor.role,
    action: trimmed ? "settings.message_text.update" : "settings.message_text.reset",
    entity: "clinic",
    entityId: actor.clinicId,
    reason: field,
  });
  return { ok: true };
}
