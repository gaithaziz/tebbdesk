import { getTranslations } from "next-intl/server";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import { savedText, type MessageField } from "./custom-text";

export type ClinicText = { field: MessageField; saved: string | null; defaultText: string };

/** A clinic's four message texts as they stand, with sample details to preview them the way a patient sees them. */
export async function clinicTexts(clinic: { nameAr: string; settings: unknown }) {
  const t = await getTranslations("ReminderText");
  const reminder = await getTranslations({ locale: "ar", namespace: "Reminders" });
  const follow = await getTranslations({ locale: "ar", namespace: "FollowUp" });
  // A sample appointment at 10:30 Amman time, shown the way patients get it (Arabic).
  const at = new Date(Date.UTC(2026, 11, 3, 7, 30));
  const sample: Record<string, string> = {
    patient: t("samplePatient"),
    clinic: clinic.nameAr,
    doctor: t("sampleDoctor"),
    date: formatDate(at, "ar"),
    time: formatTime(at, "ar", { suffix: true }),
    amount: formatMoney(15_000, "ar"),
  };
  const defaults: [MessageField, string][] = [
    ["reminderText", reminder.raw("template") as string],
    ["followupText", follow.raw("defaults.followupText") as string],
    ["followupNextLine", follow.raw("defaults.followupNextLine") as string],
    ["followupMoneyLine", follow.raw("defaults.followupMoneyLine") as string],
  ];
  const texts: ClinicText[] = defaults.map(([field, defaultText]) => ({
    field,
    saved: savedText(clinic.settings, field),
    defaultText,
  }));
  return { texts, sample };
}
