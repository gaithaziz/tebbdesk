import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { DefaultRoleCard, RoleCard } from "@/features/roles/roles-editor";
import { listDefaultRoles, listRoles } from "@/features/roles/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("RoleEditor");
  return { title: t("title") };
}

/** Settings › Roles: edit what each default role may do in this clinic; roles the clinic made earlier stay editable. */
export default function RolesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx) => {
          const t = await getTranslations("RoleEditor");
          const ts = await getTranslations("Settings");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
            discountLimitPct: ctx.member.discountLimitPct,
          };
          const [defaults, roles] = await withTenant(ctx.clinic.id, async (tx) => [
            await listDefaultRoles(tx, actor),
            await listRoles(tx, actor),
          ]);
          return (
            <Page narrow="lg">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="roles" />}
                back={{ href: "/settings", label: ts("title") }}
                title={t("title")}
              />
              <p className="mb-6 max-w-2xl text-[15px] text-muted">{t("body")}</p>
              <div className="flex flex-col gap-3">
                <p className="rounded-card border border-line bg-surface-3 px-5 py-3.5 text-[14px] text-muted">
                  {t("ownersFixed")}
                </p>
                {defaults.map((r) => (
                  <DefaultRoleCard key={r.baseRole} role={r} />
                ))}
              </div>
              {roles.length > 0 && (
                <section aria-labelledby="custom-roles" className="mt-8 flex flex-col gap-4">
                  <h2 id="custom-roles" className="text-[16px] font-semibold">
                    {t("customTitle")}
                  </h2>
                  {roles.map((r) => (
                    <RoleCard key={r.id} role={r} />
                  ))}
                </section>
              )}
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
