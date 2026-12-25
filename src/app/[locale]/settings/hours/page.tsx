import { SettingsMenu } from "@/features/settings/settings-menu";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { HoursEditor } from "@/features/settings/hours-editor";
import { getBranchHours } from "@/features/settings/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Settings.hours");
  return { title: t("title") };
}

export default function HoursPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx) => {
          const t = await getTranslations("Settings.hours");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const branch = await withTenant(ctx.clinic.id, (tx) => getBranchHours(tx, actor));
          return (
            <Page narrow="lg">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="hours" />}
                back={{ href: "/settings", label: t("back") }}
                title={t("title")}
                meta={branch?.name}
              />
              {branch ? (
                <HoursEditor initial={branch.hours} />
              ) : (
                <p className="mt-10 text-muted">{t("noBranch")}</p>
              )}
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
