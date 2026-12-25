import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { BookingSettingsForm } from "@/features/booking/booking-settings-form";
import { getBookingAdmin } from "@/features/booking/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { withTenant } from "@/server/db";
import { getEnv } from "@/server/env";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Booking.settings");
  return { title: t("title") };
}

export default function BookingSettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx) => {
          const t = await getTranslations("Booking.settings");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const data = await withTenant(ctx.clinic.id, (tx) => getBookingAdmin(tx, actor));
          const base = getEnv().APP_BASE_DOMAIN;
          const scheme = base.startsWith("localhost") ? "http" : "https";
          return (
            <Page narrow="lg">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="booking" />}
                back={{ href: "/settings", label: t("back") }}
                title={t("title")}
              />
              <BookingSettingsForm
                initial={data.settings}
                services={data.services}
                practitioners={data.practitioners}
                link={`${scheme}://${data.slug}.${base}/book`}
              />
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
