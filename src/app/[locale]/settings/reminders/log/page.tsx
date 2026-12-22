import { getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { listDeliveryLog } from "@/features/messaging/log";
import { StaffGate } from "@/features/staff/staff-gate";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatTime } from "@/lib/format";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Messaging");
  return { title: t("log.title") };
}

/** Settings › WhatsApp messages › what was sent automatically, and what became of it. */
export default function DeliveryLogPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate
        active="settings"
        allowed={(ctx) => can(ctx.member, "appointments.view_book", { mode: "write", ownedByMember: true })}
      >
        {async (ctx) => {
          const t = await getTranslations("Messaging");
          const locale = (await getLocale()) as Locale;
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const rows = await withTenant(ctx.clinic.id, (tx) => listDeliveryLog(tx, actor));
          return (
            <Page narrow="xl">
              <PageHeader back={{ href: "/settings/reminders", label: t("title") }} title={t("log.title")} />
              <Card>
                {rows.length === 0 && <p className="p-5 text-muted">{t("log.empty")}</p>}
                <ul className="divide-y divide-line-soft">
                  {rows.map((r) => (
                    <li
                      key={r.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {locale === "en" && r.patient.nameEn ? r.patient.nameEn : r.patient.nameAr}
                        </p>
                        <p className="text-[14px] text-muted">
                          {t(`log.kind.${r.kind}`)} · {formatDate(r.visitAt, locale)}{" "}
                          {formatTime(r.visitAt, locale)}
                          {r.reason && t.has(`log.reason.${r.reason}`)
                            ? ` · ${t(`log.reason.${r.reason}`)}`
                            : ""}
                        </p>
                      </div>
                      <span className="text-[14px]">{t(`log.status.${r.status}`)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
