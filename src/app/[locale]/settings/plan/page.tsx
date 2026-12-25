import { SettingsMenu } from "@/features/settings/settings-menu";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { PLAN_KEYS, SALES_WHATSAPP } from "@/features/subscription/catalog";
import { PlanCard } from "@/features/subscription/plan-card";
import { PlanUsageList } from "@/features/subscription/plan-usage";
import { planUsage } from "@/features/subscription/usage";
import { StaffGate } from "@/features/staff/staff-gate";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Plans");
  return { title: t("pageTitle") };
}

/** Settings › Plan: what the clinic's plan includes, what it uses against each limit, and how to change plan. */
export default function PlanPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx, locale) => {
          const t = await getTranslations("Plans");
          const ts = await getTranslations("Settings");
          const usage = await withTenant(ctx.clinic.id, (tx) => planUsage(tx, ctx.clinic));
          const others = PLAN_KEYS.filter((p) => p !== ctx.clinic.plan);
          return (
            <Page narrow="xl">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="plan" />}
                back={{ href: "/settings", label: ts("title") }}
                title={t("pageTitle")}
              />
              <div className="grid gap-4 lg:grid-cols-12">
                <Card className="lg:col-span-5" bodyClassName="p-5">
                  <PlanCard plan={ctx.clinic.plan} current />
                </Card>
                <div className="flex flex-col gap-4 lg:col-span-7">
                  <Card title={t("usage.title")} bodyClassName="p-5">
                    <PlanUsageList usage={usage} locale={locale} />
                  </Card>
                  <Card title={t("upgrade.title")} bodyClassName="p-5">
                    <p className="text-[15px] text-muted">{t("upgrade.body")}</p>
                    <a
                      href={`https://wa.me/${SALES_WHATSAPP}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 inline-flex h-11 items-center rounded-button border border-line-strong px-4 text-[15px] font-medium hover:bg-surface-3"
                    >
                      {t("upgrade.cta")}
                    </a>
                  </Card>
                </div>
              </div>
              <details>
                <summary className="mb-3 mt-10 cursor-pointer text-[17px] font-semibold">
                  {t("compare")}
                </summary>
                <p className="mb-4 max-w-2xl text-[15px] text-muted">{t("everyPlan")}</p>
                <div className="grid gap-4 md:grid-cols-2">
                  {others.map((p) => (
                    <Card key={p} bodyClassName="p-5">
                      <PlanCard plan={p} />
                    </Card>
                  ))}
                </div>
              </details>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
