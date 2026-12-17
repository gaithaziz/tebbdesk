"use server";

import { z } from "zod";
import { runStaff } from "@/server/action";
import { withTenant } from "@/server/db";
import { markSentManual, saveReminderText } from "./service";

import { listReminders } from "./service";
import { getTranslations } from "next-intl/server";
import { getStaffContext } from "@/server/session";
import { formatDate, formatTime } from "@/lib/format";
import { addDays, dateKeyOf } from "@/lib/tz";
import { hasFeature } from "@/features/subscription/catalog";
import { renderReminder, savedReminderText } from "./custom-text";
import { whatsappLink } from "./template";

const target = z.object({ id: z.uuid(), startsAt: z.iso.datetime() });
export async function manualReminderAction(input: unknown, confirm: unknown) {
  const parsed = target.safeParse(input);
  const stale = { ok: false, error: "stale" } as const;
  if (!parsed.success || typeof confirm !== "boolean") return stale;
  const { id, startsAt } = parsed.data;
  const tomorrow = addDays(dateKeyOf(new Date()), 1);
  if (dateKeyOf(new Date(startsAt)) !== tomorrow) return stale;
  return runStaff(
    "reminders",
    async (a) => {
      if (confirm) return withTenant(a.clinicId, (tx) => markSentManual(tx, a, id, new Date(startsAt)));
      const ctx = await getStaffContext();
      if (ctx.kind !== "ok" || ctx.clinic.id !== a.clinicId) return stale;
      const t = await getTranslations({ locale: "ar", namespace: "Reminders" });
      const rows = await withTenant(a.clinicId, (tx) => listReminders(tx, a, tomorrow));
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
      const custom = hasFeature(ctx.clinic.plan, "custom_whatsapp_text")
        ? savedReminderText(ctx.clinic.settings)
        : null;
      return {
        ok: true,
        href: whatsappLink(r.patient.phone, custom ? renderReminder(custom, vars) : t("template", vars)),
      } as const;
    },
    { noSupport: true },
  );
}
/** Saves the clinic's own reminder text (Pro, owner); an empty text goes back to the default. */
export async function saveReminderTextAction(text: unknown) {
  const parsed = z.string().max(2000).safeParse(text);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runStaff("reminders", (a) => withTenant(a.clinicId, (tx) => saveReminderText(tx, a, parsed.data)));
}
