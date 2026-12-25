import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Link } from "@/i18n/navigation";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { clinicTexts } from "@/features/reminders/clinic-texts";
import { MessagePreview } from "@/features/reminders/message-preview";
import { ReminderTextForm } from "@/features/reminders/reminder-text-form";
import { sendingState } from "@/features/messaging/connection";
import { MessagingForm } from "@/features/messaging/messaging-form";
import { readMessaging } from "@/features/messaging/settings";
import { withTenant } from "@/server/db";
import { StaffGate } from "@/features/staff/staff-gate";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("ReminderText");
  return { title: t("title") };
}

/** Settings › WhatsApp messages: what patients receive and when it is sent. The clinic edits the texts while it sends by hand. */
export default function ReminderTextPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "messages.templates")}>
        {async (ctx) => {
          const t = await getTranslations("ReminderText");
          const ts = await getTranslations("Settings");
          const { texts: messages, sample } = await clinicTexts(ctx.clinic);
          const state = await withTenant(ctx.clinic.id, (tx) => sendingState(tx, ctx.clinic.id));
          const tm = await getTranslations("Messaging");
          const automatic = ctx.clinic.whatsappMode === "automatic";
          // Their own texts while they send by hand; the server checks the same (saveMessageText).
          const canEdit =
            !automatic &&
            ctx.clinic.status !== "read_only" &&
            ctx.support?.mode !== "view" &&
            can(ctx.member, "messages.templates", { mode: "write" });
          // What this clinic uses comes first: the texts when it sends by hand, the timing when sending is automatic.
          const texts = (
            <Card key="texts" title={t("textsTitle")}>
              <p className="border-b border-line-soft px-5 py-3 text-[14px] text-muted sm:px-6">
                {canEdit ? t("editable") : t("readOnly")}
              </p>
              {messages.map(({ field, saved, defaultText }, i) => (
                <details
                  key={field}
                  open={!automatic && i === 0}
                  className="border-b border-line-soft last:border-b-0"
                >
                  <summary className="min-h-12 cursor-pointer px-5 py-3 font-medium sm:px-6">
                    {t(`fields.${field}`)}
                  </summary>
                  {canEdit ? (
                    <div className="px-5 pb-5 sm:px-6 sm:pb-6">
                      <ReminderTextForm
                        field={field}
                        label={t(`fields.${field}`)}
                        initial={saved ?? ""}
                        defaultText={defaultText}
                        sample={sample}
                      />
                    </div>
                  ) : (
                    <div className="max-w-2xl px-5 pb-5 sm:px-6 sm:pb-6">
                      <MessagePreview text={saved ?? defaultText} sample={sample} />
                      <p className="mt-2 text-[13px] text-muted">{t("previewNote")}</p>
                    </div>
                  )}
                </details>
              ))}
            </Card>
          );
          const timing = (
            <Card key="timing">
              <details open={automatic}>
                <summary className="cursor-pointer px-5 py-4 text-[16px] font-semibold sm:px-6">
                  {tm("title")}
                </summary>
                <div className="px-5 pb-5 sm:px-6 sm:pb-6">
                  <MessagingForm initial={readMessaging(ctx.clinic.settings)} automatic={automatic} />
                </div>
              </details>
            </Card>
          );
          return (
            <Page narrow="xl">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="reminders" />}
                back={{ href: "/settings", label: ts("title") }}
                title={t("title")}
              />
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
                {automatic ? [timing, texts] : [texts, timing]}
              </div>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
