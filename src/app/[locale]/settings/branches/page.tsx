import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { BranchEditForm, NewBranchForm } from "@/features/branches/branch-forms";
import { listBranches } from "@/features/branches/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { SALES_WHATSAPP } from "@/features/subscription/catalog";
import { formatPhone, formatNumber } from "@/lib/format";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Branches");
  return { title: t("title") };
}

/** Settings › Branches (phase 6): every clinic edits its branch; Pro adds more, up to its plan. */
export default function BranchesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx, locale) => {
          const t = await getTranslations("Branches");
          const ts = await getTranslations("Settings");
          const tp = await getTranslations("Plans");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
            discountLimitPct: ctx.member.discountLimitPct,
          };
          const { rows, currentId, limit, allowed } = await withTenant(ctx.clinic.id, (tx) =>
            listBranches(tx, actor),
          );
          const full = limit !== null && rows.length >= limit;
          return (
            <Page narrow="lg">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="branches" />}
                back={{ href: "/settings", label: ts("title") }}
                title={t("title")}
                meta={
                  <span className="num">
                    {limit === null
                      ? formatNumber(rows.length, locale)
                      : t("count", {
                          used: formatNumber(rows.length, locale),
                          limit: formatNumber(limit, locale),
                        })}
                  </span>
                }
              />
              <div className="flex flex-col gap-4">
                {rows.map((b) => (
                  <Card
                    key={b.id}
                    title={b.name}
                    aside={b.id === currentId ? <span className="text-muted">{t("inUse")}</span> : undefined}
                    bodyClassName="p-5"
                  >
                    <p className="wrap-anywhere">
                      {b.address} {b.phone && <bdi dir="ltr">{formatPhone(b.phone)}</bdi>}
                    </p>
                    {can(ctx.member, "settings.manage", { mode: "write" }) && (
                      <details>
                        <summary className="cursor-pointer py-2 text-brand">{t("editBranch")}</summary>
                        <BranchEditForm branch={b} canArchive={rows.length > 1} />
                      </details>
                    )}
                  </Card>
                ))}
                <Card title={t("new")} bodyClassName="p-5">
                  {!allowed ? (
                    <div className="flex flex-col gap-3">
                      <p className="text-[15px] text-muted">{tp("required")}</p>
                      <a
                        href={`https://wa.me/${SALES_WHATSAPP}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-10 w-fit items-center rounded-button border border-line-strong px-4 text-[15px] font-medium hover:bg-surface-3"
                      >
                        {tp("upgrade.cta")}
                      </a>
                    </div>
                  ) : full ? (
                    <p className="text-[15px] text-muted">{t("errors.limit_reached")}</p>
                  ) : (
                    <NewBranchForm />
                  )}
                </Card>
                <p className="text-[14px] text-muted">{t("hoursNote")}</p>
              </div>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
