import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { StaffGate } from "@/features/staff/staff-gate";
import { listRoles } from "@/features/roles/service";
import { listTeam } from "@/features/team/service";
import { AddMemberForm, MemberRow } from "@/features/team/team-view";
import { formatNumber } from "@/lib/format";
import { withTenant } from "@/server/db";
import { emailAvailable } from "@/server/email";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Team");
  return { title: t("title") };
}

export default function TeamPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx, locale) => {
          const t = await getTranslations("Team");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
            discountLimitPct: ctx.member.discountLimitPct,
          };
          const [{ rows, seats }, roles] = await withTenant(
            ctx.clinic.id,
            async (tx) => [await listTeam(tx, actor), await listRoles(tx, actor)] as const,
          );
          const customRoles = roles.map((r) => ({
            id: r.id,
            name: locale === "en" && r.nameEn ? r.nameEn : r.nameAr,
          }));
          const seatsFull = seats.limit !== null && seats.used >= seats.limit;
          return (
            <Page narrow="lg">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="team" />}
                back={{ href: "/settings", label: t("back") }}
                title={t("title")}
                meta={
                  <span>
                    {t("seats", {
                      used: formatNumber(seats.used, locale),
                      limit: seats.limit === null ? "∞" : formatNumber(seats.limit, locale),
                    })}
                  </span>
                }
              />
              <div className="flex flex-col gap-4">
                <AddMemberForm
                  seatsFull={seatsFull}
                  emailInvites={emailAvailable()}
                  viewerIsOwner={ctx.member.role === "owner"}
                />
                <Card title={t("members")} count={formatNumber(rows.length, locale)}>
                  <ul>
                    {rows.map((r) => (
                      <MemberRow
                        key={r.memberId}
                        row={r}
                        isSelf={r.userId === ctx.user.id}
                        customRoles={customRoles}
                        viewerIsOwner={ctx.member.role === "owner"}
                      />
                    ))}
                  </ul>
                </Card>
              </div>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
