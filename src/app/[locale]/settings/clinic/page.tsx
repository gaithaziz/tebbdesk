import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { PACK_KEYS, getPack } from "@/features/packs";
import { getTemplate } from "@/features/forms/templates";
import { listServices } from "@/features/settings/service";
import { PackPicker } from "@/features/packs/pack-picker";
import { ClinicForm } from "@/features/settings/clinic-form";
import { getIdentity } from "@/features/settings/clinic";
import { StaffGate } from "@/features/staff/staff-gate";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Settings.clinic");
  return { title: t("title") };
}

export default function ClinicSettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx, locale) => {
          const t = await getTranslations("Settings.clinic");
          const tp = await getTranslations("Packs");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const { initial, existing } = await withTenant(ctx.clinic.id, async (tx) => ({
            initial: await getIdentity(tx, actor),
            existing: new Set((await listServices(tx, actor)).map((service) => service.nameAr)),
          }));
          const previews = Object.fromEntries(
            PACK_KEYS.map((key) => {
              const pack = getPack(key);
              return [
                key,
                {
                  services: pack.services
                    .filter((service) => !existing.has(service.nameAr))
                    .map((service) => (locale === "en" ? service.nameEn : service.nameAr)),
                  forms: pack.forms.flatMap((key) => {
                    const form = getTemplate(key);
                    return form ? [locale === "en" ? form.titleEn : form.titleAr] : [];
                  }),
                  widgets: pack.widgets,
                },
              ];
            }),
          );
          return (
            <Page narrow="lg">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="clinic" />}
                back={{ href: "/settings", label: t("back") }}
                title={t("title")}
              />
              <div className="flex flex-col gap-4">
                <Card bodyClassName="p-5 sm:p-6">
                  <ClinicForm initial={initial} />
                </Card>
                <Card title={tp("title")}>
                  <PackPicker
                    previews={previews}
                    current={ctx.clinic.specialtyPack}
                    keys={PACK_KEYS}
                    drafts={PACK_KEYS.filter((k) => getPack(k).status === "draft")}
                  />
                </Card>
              </div>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
