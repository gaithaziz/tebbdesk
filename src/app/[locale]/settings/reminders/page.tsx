import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { savedText, type MessageField } from "@/features/reminders/custom-text";
import { ReminderTextForm } from "@/features/reminders/reminder-text-form";
import { StaffGate } from "@/features/staff/staff-gate";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("ReminderText");
  return { title: t("title") };
}

/** Settings › WhatsApp messages: the clinic's own reminder and follow-up texts, on every plan. */
export default function ReminderTextPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "messages.templates")}>
        {async (ctx) => {
          const t = await getTranslations("ReminderText");
          const ts = await getTranslations("Settings");
          const reminder = await getTranslations({ locale: "ar", namespace: "Reminders" });
          const follow = await getTranslations({ locale: "ar", namespace: "FollowUp" });
          // A sample appointment at 10:30 Amman time, shown the way patients get it (Arabic).
          const at = new Date(Date.UTC(2026, 11, 3, 7, 30));
          const sample = {
            patient: t("samplePatient"),
            clinic: ctx.clinic.nameAr,
            doctor: t("sampleDoctor"),
            date: formatDate(at, "ar"),
            time: formatTime(at, "ar", { suffix: true }),
            amount: formatMoney(15_000, "ar"),
          };
          const fields: [MessageField, string][] = [
            ["reminderText", reminder.raw("template") as string],
            ["followupText", follow.raw("defaults.followupText") as string],
            ["followupNextLine", follow.raw("defaults.followupNextLine") as string],
            ["followupMoneyLine", follow.raw("defaults.followupMoneyLine") as string],
          ];
          return (
            <Page narrow="xl">
              <PageHeader back={{ href: "/settings", label: ts("title") }} title={t("title")} />
              <p className="mb-4 max-w-2xl text-[15px] text-muted">{t("body")}</p>
              <div className="flex flex-col gap-4">
                {fields.map(([field, defaultText]) => (
                  <Card key={field} bodyClassName="p-5 sm:p-6">
                    <ReminderTextForm
                      field={field}
                      label={t(`fields.${field}`)}
                      initial={savedText(ctx.clinic.settings, field) ?? ""}
                      defaultText={defaultText}
                      sample={sample}
                    />
                  </Card>
                ))}
              </div>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
