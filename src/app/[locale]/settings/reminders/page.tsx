import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Link } from "@/i18n/navigation";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { savedText, type MessageField } from "@/features/reminders/custom-text";
import { ReminderTextForm } from "@/features/reminders/reminder-text-form";
import { sendingState } from "@/features/messaging/connection";
import { MessagingForm } from "@/features/messaging/messaging-form";
import { readMessaging } from "@/features/messaging/settings";
import { withTenant } from "@/server/db";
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
          const state = await withTenant(ctx.clinic.id, (tx) => sendingState(tx, ctx.clinic.id));
          const tm = await getTranslations("Messaging");
          const automatic = ctx.clinic.whatsappMode === "automatic";
          return (
            <Page narrow="xl">
              <PageHeader back={{ href: "/settings", label: ts("title") }} title={t("title")} />
              <p className="mb-4 max-w-2xl text-[15px] text-muted">{t("body")}</p>
              {automatic && (
                <p className="mb-4">
                  <Link href="/settings/reminders/log" className="font-medium text-brand hover:underline">
                    {tm("log.link")}
                  </Link>
                </p>
              )}
              <div className="flex flex-col gap-4">
                <Card bodyClassName="p-5 sm:p-6">
                  <p className="font-semibold">{automatic ? tm("status.automatic") : tm("status.manual")}</p>
                  <p className="mt-1 text-[14px] text-muted">
                    {automatic && !state.active
                      ? tm(`status.reason.${state.reason}`)
                      : automatic
                        ? ""
                        : tm("status.contact")}
                  </p>
                  {automatic && <p className="mt-2 text-[14px] text-muted">{tm("status.standardText")}</p>}
                </Card>
                <Card bodyClassName="p-5 sm:p-6">
                  <h2 className="mb-4 text-[18px] font-semibold">{tm("title")}</h2>
                  <MessagingForm initial={readMessaging(ctx.clinic.settings)} automatic={automatic} />
                </Card>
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
