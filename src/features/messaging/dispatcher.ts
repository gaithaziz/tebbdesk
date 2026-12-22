import { and, asc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { patientBalance } from "@/features/billing/service";
import { FOLLOWUP_TEMPLATE_KEY } from "@/features/reminders/follow-up";
import { REMINDER_TEMPLATE_KEY } from "@/features/reminders/template";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import type { Tx } from "@/server/db";
import {
  appointments,
  clinics,
  members,
  messages,
  patients,
  providerMessageRoutes,
  users,
  type TemplateKind,
} from "@/server/db/schema";
import { ProviderError, type ProviderConnection, type WhatsAppProvider } from "@/server/whatsapp";
import { renderMessage } from "@/features/reminders/custom-text";
import { SECOND_REMINDER_KEY } from "./planner";
import { MAX_ATTEMPTS, retryDelayMs } from "./schedule";
import { readMessaging } from "./settings";
import {
  currentApproved,
  DETAILS,
  DETAILS_FALLBACK,
  ensureTemplate,
  LINES,
  refreshTemplates,
} from "./templates";

const BATCH = 10;

export type DispatchResult = {
  sent: number;
  retried: number;
  failed: number;
  cancelled: number;
  skipped: number;
};

const kindOf = (key: string): TemplateKind => (key === FOLLOWUP_TEMPLATE_KEY ? "followup" : "reminder");

type Claimed = {
  id: string;
  clinicId: string;
  appointmentId: string;
  patientId: string;
  templateKey: string;
  attempts: number;
  slotStartsAt: Date | null;
};

/** What a message needs from the database to be written for one visit. */
async function context(tx: Tx, row: Claimed) {
  const [r] = await tx
    .select({
      status: appointments.status,
      startsAt: appointments.startsAt,
      pendingApproval: appointments.pendingApproval,
      apptDeleted: appointments.deletedAt,
      reminderOptIn: appointments.reminderOptIn,
      patientName: patients.nameAr,
      phone: patients.phone,
      optIn: patients.whatsappOptIn,
      patientDeleted: patients.deletedAt,
      doctor: users.name,
    })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(members, eq(members.id, appointments.practitionerId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(appointments.id, row.appointmentId));
  return r ?? null;
}

/** The text of the follow-up's optional lines, written the moment the message goes out. */
async function followUpDetails(tx: Tx, settings: unknown, patientId: string, now: Date): Promise<string> {
  const m = readMessaging(settings);
  const parts: string[] = [];
  if (m.followup.includeNextVisit) {
    const [next] = await tx
      .select({ startsAt: appointments.startsAt, doctor: users.name })
      .from(appointments)
      .innerJoin(members, eq(members.id, appointments.practitionerId))
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(
          eq(appointments.patientId, patientId),
          inArray(appointments.status, ["booked", "confirmed"]),
          eq(appointments.pendingApproval, false),
          isNull(appointments.deletedAt),
          gt(appointments.startsAt, now),
        ),
      )
      .orderBy(asc(appointments.startsAt))
      .limit(1);
    if (next)
      parts.push(
        renderMessage(LINES.next, {
          date: formatDate(next.startsAt, "ar"),
          time: formatTime(next.startsAt, "ar", { suffix: true }),
          doctor: next.doctor,
        }),
      );
  }
  if (m.followup.amount === "when_owed") {
    const owed = await patientBalance(tx, patientId);
    if (owed > 0) parts.push(renderMessage(LINES.money, { amount: formatMoney(owed, "ar") }));
  }
  // A template variable can't hold line breaks, so the lines are joined with a space.
  return parts.join(" ").replace(/\s+/g, " ").trim() || DETAILS_FALLBACK;
}

/**
 * One sending pass for one clinic that is active (docs/WHATSAPP-AUTOMATION-PLAN.md §7.2). Claims due rows with
 * `for update skip locked`, so two workers never send the same message; re-checks each visit at the last moment.
 */
export async function dispatchClinic(
  tx: Tx,
  clinicId: string,
  provider: WhatsAppProvider,
  conn: ProviderConnection,
  now = new Date(),
): Promise<DispatchResult> {
  const out: DispatchResult = { sent: 0, retried: 0, failed: 0, cancelled: 0, skipped: 0 };
  const [clinic] = await tx
    .select({ settings: clinics.settings, nameAr: clinics.nameAr, status: clinics.status })
    .from(clinics)
    .where(eq(clinics.id, clinicId));
  if (!clinic || !["trial", "active", "past_due"].includes(clinic.status)) return out;

  await refreshTemplates(tx, provider, conn, now);
  const m = readMessaging(clinic.settings);
  if (m.reminder.enabled) await ensureTemplate(tx, clinicId, "reminder", provider, conn, now);
  if (m.followup.enabled) await ensureTemplate(tx, clinicId, "followup", provider, conn, now);

  const due = await tx
    .select({
      id: messages.id,
      clinicId: messages.clinicId,
      appointmentId: messages.appointmentId,
      patientId: messages.patientId,
      templateKey: messages.templateKey,
      attempts: messages.attempts,
      slotStartsAt: messages.slotStartsAt,
    })
    .from(messages)
    .where(
      and(
        eq(messages.channel, "api"),
        eq(messages.status, "scheduled"),
        lte(messages.dueAt, now),
        or(isNull(messages.nextAttemptAt), lte(messages.nextAttemptAt, now)),
      ),
    )
    .orderBy(asc(messages.dueAt))
    .limit(BATCH)
    .for("update", { skipLocked: true });

  for (const row of due as (Claimed & { appointmentId: string | null })[]) {
    if (!row.appointmentId) continue;
    const ctx = await context(tx, row as Claimed);
    const follow = row.templateKey === FOLLOWUP_TEMPLATE_KEY;
    const statusOk =
      ctx && (follow ? ctx.status === "completed" : ["booked", "confirmed"].includes(ctx.status));
    const consent = ctx && (follow ? ctx.optIn : ctx.optIn && ctx.reminderOptIn);
    // The visit moved since this was planned: leave the row, the planner re-plans it for the new time.
    if (ctx && !follow && row.slotStartsAt && ctx.startsAt.getTime() !== row.slotStartsAt.getTime()) continue;
    if (!ctx || !statusOk || !consent || ctx.apptDeleted || ctx.patientDeleted || ctx.pendingApproval) {
      await tx
        .update(messages)
        .set({ status: "cancelled", errorCode: "visit_changed" })
        .where(eq(messages.id, row.id));
      out.cancelled++;
      continue;
    }
    // A reminder for a visit that has begun is useless.
    if (!follow && ctx.startsAt.getTime() <= now.getTime()) {
      await tx
        .update(messages)
        .set({ status: "skipped", errorCode: "too_late" })
        .where(eq(messages.id, row.id));
      out.skipped++;
      continue;
    }

    const kind = kindOf(row.templateKey);
    let template = await currentApproved(tx, kind);
    if (!template) {
      // No approved wording yet: make sure one is submitted, and wait (never send unapproved text).
      await ensureTemplate(tx, clinicId, kind, provider, conn, now);
      template = await currentApproved(tx, kind);
      if (!template) continue;
    }

    const values: Record<string, string> = {
      patient: ctx.patientName,
      clinic: clinic.nameAr,
      doctor: ctx.doctor,
      date: formatDate(ctx.startsAt, "ar"),
      time: formatTime(ctx.startsAt, "ar", { suffix: true }),
    };
    if (follow) values[DETAILS] = await followUpDetails(tx, clinic.settings, row.patientId, now);
    const variables = template.variableOrder.map((name) => values[name] ?? "-");

    try {
      const { providerMessageId } = await provider.sendTemplate(conn, {
        to: ctx.phone,
        templateName: template.providerTemplateName,
        language: template.language,
        variables,
      });
      await tx
        .update(messages)
        .set({
          status: "sent",
          sentAt: now,
          metaMessageId: providerMessageId,
          wordingHash: template.wordingHash,
          providerTemplate: template.providerTemplateName,
          attempts: row.attempts + 1,
          error: null,
          errorCode: null,
        })
        .where(eq(messages.id, row.id));
      await tx
        .insert(providerMessageRoutes)
        .values({ provider: provider.name, providerMessageId, clinicId })
        .onConflictDoNothing();
      out.sent++;
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError("unknown", true);
      const attempts = row.attempts + 1;
      if (err.retryable && attempts < MAX_ATTEMPTS) {
        await tx
          .update(messages)
          .set({
            attempts,
            nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)),
            errorCode: err.code,
          })
          .where(eq(messages.id, row.id));
        out.retried++;
        continue;
      }
      // Permanent: the first reminder and the follow-up go to their manual lists; a second reminder is just failed.
      const hasManualList = row.templateKey === REMINDER_TEMPLATE_KEY || follow;
      await tx
        .update(messages)
        .set(
          hasManualList && !(row.templateKey === SECOND_REMINDER_KEY)
            ? { channel: "manual", status: "pending_manual", attempts, errorCode: err.code }
            : { status: "failed", attempts, errorCode: err.code },
        )
        .where(eq(messages.id, row.id));
      out.failed++;
    }
  }
  return out;
}
