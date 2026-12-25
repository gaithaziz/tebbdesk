import { parsePeriod } from "@/features/finance/period";
import { dateKeyOf } from "@/lib/tz";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { BalanceList } from "@/features/finance/balance-list";
import { FinanceTabs } from "@/features/finance/finance-tabs";
import { allDebts } from "@/features/finance/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { formatMoney } from "@/lib/format";
import { withTenant } from "@/server/db";
import { can, grantOf } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Finance");
  return { title: t("debtsList") };
}

/**
 * Everyone who still owes, oldest first. Payments are collected here or from the patient: the accountant can't open
 * patients, so this list is their only way to take money.
 */
export default function DebtsPage({ searchParams }: PageProps<"/[locale]/finance/debts">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="finance" allowed={(ctx) => grantOf(ctx.member, "finance.view")?.level === "full"}>
        {async (ctx, locale) => {
          const t = await getTranslations("Finance");
          const { month, from, to } = await searchParams;
          const period = parsePeriod(from, to, dateKeyOf(new Date()));
          const query = period
            ? `from=${period.start}&to=${period.end}`
            : typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
              ? `month=${month}`
              : "";
          const now = new Date();
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const canCollect = can(ctx.member, "payments.collect", { mode: "write" });
          const canOpenPatient = can(ctx.member, "patients.manage", { mode: "read" });
          const d = await withTenant(ctx.clinic.id, (tx) => allDebts(tx, actor, now));
          return (
            <Page narrow="xl">
              <PageHeader title={t("title")} />
              <FinanceTabs current="balances" query={query} />
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-[17px] font-semibold">{t("debtsList")}</h2>
                <p className="num text-[20px] font-semibold">{formatMoney(d.totalFils, locale)}</p>
              </div>
              {d.list.length === 0 ? (
                <p className="text-muted">{t("noDebts")}</p>
              ) : (
                <BalanceList
                  rows={d.list.map(({ patientId, name, fileNo, since, fils }) => ({
                    patientId,
                    name,
                    fileNo,
                    since,
                    fils,
                  }))}
                  overdueBefore={new Date(now.getTime() - 30 * 86_400_000)}
                  canCollect={canCollect}
                  canOpenPatient={canOpenPatient}
                />
              )}
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
