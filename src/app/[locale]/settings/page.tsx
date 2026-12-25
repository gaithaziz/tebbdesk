import { settingsKeys } from "@/features/settings/pages";
import { SettingsIndex } from "@/features/settings/settings-index";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { StaffGate } from "@/features/staff/staff-gate";
import { Link } from "@/i18n/navigation";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx) => {
          const t = await getTranslations("Settings");
          return (
            <Page narrow="lg">
              <PageHeader
                title={t("title")}
                actions={
                  <Link className="text-brand underline" href="/settings/setup">
                    {t("setup.start")}
                  </Link>
                }
              />
              <SettingsIndex keys={settingsKeys(Boolean(ctx.support))} />
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
