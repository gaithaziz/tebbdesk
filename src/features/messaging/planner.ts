import { and, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { FOLLOWUP_TEMPLATE_KEY } from "@/features/reminders/follow-up";
import { REMINDER_TEMPLATE_KEY } from "@/features/reminders/template";
import type { Tx } from "@/server/db";
import { appointments, clinics, messages, patients } from "@/server/db/schema";
import { planFollowUp, planReminder, type Plan } from "./schedule";
import { readMessaging } from "./settings";

/** The key of the second reminder (the first keeps the key manual mode has always used, so history stays valid). */
export const SECOND_REMINDER_KEY = "appointment_reminder_2";

const DAY = 86_400_000;
/** How far ahead visits are planned. The longest "days before" choice is 3, so 4 days always covers it. */
const HORIZON_DAYS = 4;

const optedIn = and(eq(appointments.reminderOptIn, true), eq(patients.whatsappOptIn, true));

type Row = typeof messages.$inferInsert;

/**
 * Writes (or re-plans) one message row for a visit. A visit moved to another time re-plans its row, even one already
 * sent, so the patient is told the new time (docs/DOMAIN.md › Reminder message). A manual row waiting from before
 * automatic mode was switched on is taken over; one staff already marked sent is left alone.
 */
async function upsert(tx: Tx, row: Row) {
  await tx
    .insert(messages)
    .values(row)
    .onConflictDoUpdate({
      target: [messages.appointmentId, messages.templateKey],
      set: {
        channel: row.channel,
        status: row.status,
        dueAt: row.dueAt,
        slotStartsAt: row.slotStartsAt,
        errorCode: row.errorCode ?? null,
        attempts: 0,
        nextAttemptAt: null,
        error: null,
        metaMessageId: null,
        sentAt: null,
        deliveredAt: null,
        readAt: null,
      },
      setWhere: sql`(${messages.slotStartsAt} is null and ${messages.status} = 'pending_manual')
        or (${messages.slotStartsAt} is not null and ${messages.slotStartsAt} <> excluded.slot_starts_at)
        or (${messages.channel} = 'api' and ${messages.status} in ('scheduled', 'skipped', 'cancelled')
            and (${messages.status} is distinct from excluded.status or ${messages.dueAt} is distinct from excluded.due_at))`,
    });
}

function rowFor(
  clinicId: string,
  appointmentId: string,
  patientId: string,
  key: string,
  slotStartsAt: Date,
  plan: Plan,
): Row {
  const base = {
    clinicId,
    appointmentId,
    patientId,
    templateKey: key,
    slotStartsAt,
    channel: "api" as const,
  };
  return "dueAt" in plan
    ? { ...base, status: "scheduled", dueAt: plan.dueAt }
    : { ...base, status: "skipped", errorCode: plan.skip };
}

/**
 * One planning pass for one clinic in automatic mode (docs/WHATSAPP-AUTOMATION-PLAN.md §7.1). Safe to run any number of
 * times: a visit's message is unique per template key.
 */
export async function planClinic(tx: Tx, clinicId: string, now = new Date()): Promise<void> {
  const [clinic] = await tx
    .select({ settings: clinics.settings })
    .from(clinics)
    .where(eq(clinics.id, clinicId));
  if (!clinic) return;
  const m = readMessaging(clinic.settings);

  // Reminders for visits coming up.
  const coming = await tx
    .select({
      id: appointments.id,
      patientId: appointments.patientId,
      startsAt: appointments.startsAt,
      bookedAt: appointments.createdAt,
    })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .where(
      and(
        eq(appointments.pendingApproval, false),
        isNull(appointments.deletedAt),
        isNull(patients.deletedAt),
        inArray(appointments.status, ["booked", "confirmed"]),
        optedIn,
        gt(appointments.startsAt, now),
        lt(appointments.startsAt, new Date(now.getTime() + HORIZON_DAYS * DAY)),
      ),
    );
  for (const a of coming) {
    for (const [slot, key] of [
      ["first", REMINDER_TEMPLATE_KEY],
      ["second", SECOND_REMINDER_KEY],
    ] as const) {
      const plan = planReminder(a.startsAt, a.bookedAt, slot, m, now);
      if ("skip" in plan && plan.skip === "off") continue;
      await upsert(tx, rowFor(clinicId, a.id, a.patientId, key, a.startsAt, plan));
    }
  }

  // Follow-ups for visits that finished recently (never back-send older ones).
  if (m.followup.enabled) {
    const done = await tx
      .select({ id: appointments.id, patientId: appointments.patientId, endedAt: appointments.endedAt })
      .from(appointments)
      .innerJoin(patients, eq(patients.id, appointments.patientId))
      .where(
        and(
          eq(appointments.status, "completed"),
          isNull(appointments.deletedAt),
          isNull(patients.deletedAt),
          eq(patients.whatsappOptIn, true),
          gte(appointments.endedAt, new Date(now.getTime() - DAY)),
        ),
      );
    for (const a of done) {
      if (!a.endedAt) continue;
      const plan = planFollowUp(a.endedAt, m);
      if ("skip" in plan && plan.skip === "off") continue;
      await upsert(tx, rowFor(clinicId, a.id, a.patientId, FOLLOWUP_TEMPLATE_KEY, a.endedAt, plan));
    }
  }

  await cancelStale(tx);
}

/**
 * Waiting automatic messages whose visit is no longer one that should be messaged (cancelled, deleted, a follow-up whose
 * visit was undone, a patient who withdrew consent) are cancelled. A message planned for a time the visit has since left
 * is re-planned by `upsert`, so it is not touched here.
 */
export async function cancelStale(tx: Tx): Promise<number> {
  const waiting = await tx
    .select({
      id: messages.id,
      key: messages.templateKey,
      status: appointments.status,
      deleted: appointments.deletedAt,
      pending: appointments.pendingApproval,
      reminderOptIn: appointments.reminderOptIn,
      patientOptIn: patients.whatsappOptIn,
      patientDeleted: patients.deletedAt,
    })
    .from(messages)
    .innerJoin(appointments, eq(appointments.id, messages.appointmentId))
    .innerJoin(patients, eq(patients.id, messages.patientId))
    .where(and(eq(messages.channel, "api"), eq(messages.status, "scheduled")));
  const stale = waiting.filter((w) => {
    const follow = w.key === FOLLOWUP_TEMPLATE_KEY;
    const statusOk = follow ? w.status === "completed" : w.status === "booked" || w.status === "confirmed";
    const consent = follow ? w.patientOptIn : w.patientOptIn && w.reminderOptIn;
    return !statusOk || w.deleted !== null || w.pending || !consent || w.patientDeleted !== null;
  });
  if (stale.length === 0) return 0;
  await tx
    .update(messages)
    .set({ status: "cancelled", errorCode: "visit_changed" })
    .where(
      inArray(
        messages.id,
        stale.map((s) => s.id),
      ),
    );
  return stale.length;
}

/**
 * Hands waiting automatic messages back to the manual lists: used when a clinic goes back to manual, or automatic
 * sending can't run (no key, provider down). Only first reminders and follow-ups have a manual list; others are dropped.
 * `soonerThan` limits it to messages for visits starting before that time (default: all).
 */
export async function releaseToManual(tx: Tx, soonerThan?: Date): Promise<number> {
  const waiting = await tx
    .select({ id: messages.id, key: messages.templateKey })
    .from(messages)
    .innerJoin(appointments, eq(appointments.id, messages.appointmentId))
    .where(
      and(
        eq(messages.channel, "api"),
        eq(messages.status, "scheduled"),
        soonerThan ? lt(appointments.startsAt, soonerThan) : undefined,
      ),
    );
  const manualKeys = new Set([REMINDER_TEMPLATE_KEY, FOLLOWUP_TEMPLATE_KEY]);
  const toManual = waiting.filter((w) => manualKeys.has(w.key)).map((w) => w.id);
  const drop = waiting.filter((w) => !manualKeys.has(w.key)).map((w) => w.id);
  if (toManual.length)
    await tx
      .update(messages)
      .set({ channel: "manual", status: "pending_manual", errorCode: "automatic_unavailable" })
      .where(inArray(messages.id, toManual));
  if (drop.length)
    await tx
      .update(messages)
      .set({ status: "cancelled", errorCode: "automatic_unavailable" })
      .where(inArray(messages.id, drop));
  return waiting.length;
}
