"use server";

import { z } from "zod";
import { runStaff } from "@/server/action";
import { withTenant } from "@/server/db";
import { manualListDay, markSentManual, saveMessageText } from "./service";

import { listReminders } from "./service";
import { getTranslations } from "next-intl/server";
import { getStaffContext } from "@/server/session";
import { formatDate, formatTime } from "@/lib/format";
import { dateKeyOf } from "@/lib/tz";
import { MESSAGE_FIELDS, renderMessage, savedText, type MessageField } from "./custom-text";
import { draftFollowUp, markFollowUpSent } from "./follow-up";
import { whatsappLink } from "./template";

const target = z.object({ id: z.uuid(), startsAt: z.iso.datetime() });
export async function manualReminderAction(input: unknown, confirm: unknown) {
  const parsed = target.safeParse(input);
  const stale = { ok: false, error: "stale" } as const;
  if (!parsed.success || typeof confirm !== "boolean") return stale;
  const { id, startsAt } = parsed.data;
  const today = dateKeyOf(new Date());
  return runStaff(
    "reminders",
    async (a) => {
      const listDay = await withTenant(a.clinicId, (tx) => manualListDay(tx, a.clinicId, today));
      if (!listDay || dateKeyOf(new Date(startsAt)) !== listDay) return stale;
      if (confirm) return withTenant(a.clinicId, (tx) => markSentManual(tx, a, id, new Date(startsAt)));
      const ctx = await getStaffContext();
      if (ctx.kind !== "ok" || ctx.clinic.id !== a.clinicId) return stale;
      const t = await getTranslations({ locale: "ar", namespace: "Reminders" });
      const rows = await withTenant(a.clinicId, (tx) => listReminders(tx, a, listDay));
      const r = rows.find(
        (row) => row.id === id && row.startsAt.toISOString() === startsAt && row.status === "pending_manual",
      );
      if (!r) return stale;
      const vars = {
        patient: r.patient.nameAr,
        clinic: ctx.clinic.nameAr,
        doctor: r.doctorName,
        date: formatDate(r.startsAt, "ar"),
        time: formatTime(r.startsAt, "ar", { suffix: true }),
      };
      const custom = savedText(ctx.clinic.settings, "reminderText");
      return {
        ok: true,
        href: whatsappLink(r.patient.phone, custom ? renderMessage(custom, vars) : t("template", vars)),
      } as const;
    },
    { noSupport: true },
  );
}
const clinicTextInput = z.object({
  field: z.enum(Object.keys(MESSAGE_FIELDS) as [MessageField, ...MessageField[]]),
  text: z.string().max(2000),
});

/** The clinic saves one of its own texts (manual sending only); an empty one goes back to the default. */
export async function saveMessageTextAction(input: unknown) {
  const parsed = clinicTextInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runStaff("reminders", (a) =>
    withTenant(a.clinicId, (tx) => saveMessageText(tx, a, parsed.data.field, parsed.data.text)),
  );
}

export async function followUpDraftAction(appointmentId: unknown) {
  const id = z.uuid().safeParse(appointmentId);
  const stale = { ok: false as const, error: "stale" as const };
  if (!id.success) return stale;
  const t = await getTranslations({ locale: "ar", namespace: "FollowUp" });
  const defaults = {
    followupText: t.raw("defaults.followupText") as string,
    followupNextLine: t.raw("defaults.followupNextLine") as string,
    followupMoneyLine: t.raw("defaults.followupMoneyLine") as string,
  };
  return runStaff(
    "reminders",
    async (a) => {
      const draft = await withTenant(a.clinicId, (tx) => draftFollowUp(tx, a, id.data, defaults));
      return draft ? { ok: true as const, draft } : stale;
    },
    { noSupport: true },
  );
}

export async function followUpSentAction(appointmentId: unknown) {
  const id = z.uuid().safeParse(appointmentId);
  const stale = { ok: false as const, error: "stale" as const };
  if (!id.success) return stale;
  return runStaff(
    "reminders",
    async (a) =>
      (await withTenant(a.clinicId, (tx) => markFollowUpSent(tx, a, id.data)))
        ? { ok: true as const }
        : stale,
    { noSupport: true },
  );
}
