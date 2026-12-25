import { SettingsMenu } from "@/features/settings/settings-menu";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { FolderSettings } from "@/features/files/folder-settings";
import { listFolders } from "@/features/files/folders";
import { StaffGate } from "@/features/staff/staff-gate";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Settings.files");
  return { title: t("title") };
}

/** Settings › File folders: the owner names, orders, adds and hides the folders patient files are kept in. */
export default function FileFoldersPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx) => {
          const t = await getTranslations("Settings.files");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const folders = await withTenant(ctx.clinic.id, (tx) => listFolders(tx, actor));
          return (
            <Page narrow="md">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="files" />}
                back={{ href: "/settings", label: t("back") }}
                title={t("title")}
              />
              <p className="mb-5 text-[15px] text-muted">{t("intro")}</p>
              <FolderSettings folders={folders} />
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
