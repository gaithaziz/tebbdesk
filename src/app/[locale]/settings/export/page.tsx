import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { ExportPanel } from "@/features/export/export-panel";
import { listExports } from "@/features/export/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";
import { isStorageConfigured } from "@/server/storage";

export async function generateMetadata() {
  const t = await getTranslations("Export");
  return { title: t("title") };
}

export default function ExportPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage") && !ctx.support}>
        {async (ctx) => {
          const t = await getTranslations("Export");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const list = await withTenant(ctx.clinic.id, (tx) => listExports(tx, actor));
          return (
            <Page narrow="lg">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="export" />}
                back={{ href: "/settings", label: t("back") }}
                title={t("title")}
              />
              <ExportPanel
                storageReady={isStorageConfigured()}
                exports={list.map((e) => ({
                  id: e.id,
                  status: e.status,
                  createdAt: e.createdAt.toISOString(),
                  expiresAt: e.expiresAt?.toISOString() ?? null,
                  expired: e.expired,
                  parts: e.parts,
                }))}
              />
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
