import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { getBookingOptions } from "@/features/appointments/service";
import { CalendarSettings } from "@/features/calendar/calendar-settings";
import { listRooms, loadBlockRules, memberHoursMap } from "@/features/calendar/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { dateKeyOf } from "@/lib/tz";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Settings.calendar");
  return { title: t("title") };
}

export default function CalendarSettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx) => {
          const t = await getTranslations("Settings.calendar");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const data = await withTenant(ctx.clinic.id, async (tx) => {
            const { practitioners } = await getBookingOptions(tx, actor);
            const hours = await memberHoursMap(
              tx,
              practitioners.map((p) => p.memberId),
            );
            return {
              rooms: await listRooms(tx, actor, true),
              blocks: await loadBlockRules(tx, actor),
              practitioners: practitioners.map((p) => ({ ...p, hours: hours[p.memberId] ?? null })),
            };
          });
          return (
            <Page narrow="lg">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="calendar" />}
                back={{ href: "/settings", label: t("back") }}
                title={t("title")}
              />
              <CalendarSettings
                rooms={data.rooms}
                practitioners={data.practitioners}
                today={dateKeyOf(new Date())}
                blocks={data.blocks.map((b) => ({
                  ...b,
                  startsAt: b.startsAt?.toISOString() ?? null,
                  endsAt: b.endsAt?.toISOString() ?? null,
                }))}
              />
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
