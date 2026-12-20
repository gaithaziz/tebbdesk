import { parsePeriod } from "@/features/finance/period";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { FINANCE_TABS, FinanceView, OwnIncomeView } from "@/features/finance/finance-view";
import { financeMonth, monthKeyOf, ownIncome, recurringFor, reports } from "@/features/finance/service";
import { BranchMoneyPanel, SharesPanel } from "@/features/finance/shares-view";
import { listDiscounts } from "@/features/finance/discounts";
import { DiscountsPanel } from "@/features/finance/discounts-view";
import { listDebts } from "@/features/finance/debts";
import { DebtsPanel } from "@/features/finance/debts-view";
import { moneyByBranch, ownShare, shareFormOptions, sharesFor } from "@/features/finance/shares";
import { PageSkeleton } from "@/components/ui/page";
import { StaffGate } from "@/features/staff/staff-gate";
import { dateKeyOf } from "@/lib/tz";
import { withTenant } from "@/server/db";
import { can, grantOf } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Finance");
  return { title: t("title") };
}

export default function FinancePage({ searchParams }: PageProps<"/[locale]/finance">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="finance" allowed={(ctx) => Boolean(grantOf(ctx.member, "finance.view"))}>
        {async (ctx, locale) => {
          const now = new Date();
          const sp = await searchParams;
          const raw = sp.month;
          const tab = FINANCE_TABS.find((k) => k === sp.tab) ?? "overview";
          const period = parsePeriod(sp.from, sp.to, dateKeyOf(now));
          const month = period?.end.slice(0, 7) ?? monthKeyOf(typeof raw === "string" ? raw : undefined, now);
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          if (grantOf(ctx.member, "finance.view")?.level !== "full") {
            const [own, share] = await withTenant(
              ctx.clinic.id,
              async (tx) =>
                [
                  await ownIncome(tx, actor, month, period),
                  await ownShare(tx, actor, month, period),
                ] as const,
            );
            return (
              <OwnIncomeView period={period} today={dateKeyOf(now)} own={own} share={share} locale={locale} />
            );
          }
          const [data, rep, recurring] = await withTenant(
            ctx.clinic.id,
            async (tx) =>
              [
                await financeMonth(tx, actor, month, now, period),
                await reports(tx, actor, month, period),
                await recurringFor(tx, actor, month, now),
              ] as const,
          );
          const extra = await withTenant(ctx.clinic.id, async (tx) => ({
            shares: tab === "shares" ? await sharesFor(tx, actor, month, period) : null,
            options: tab === "shares" ? await shareFormOptions(tx) : null,
            byBranch: tab === "reports" ? await moneyByBranch(tx, actor, month, period) : null,
            debts: tab === "debts" ? await listDebts(tx, actor, now) : null,
            discounts: tab === "discounts" ? await listDiscounts(tx, actor, month, period) : null,
          }));
          return (
            <FinanceView
              period={period}
              data={data}
              reports={rep}
              recurring={recurring}
              locale={locale}
              today={dateKeyOf(now)}
              tab={tab}
              canOpenPatient={can(ctx.member, "patients.manage", { mode: "read" })}
              sharesPanel={
                extra.shares && extra.options ? (
                  <SharesPanel rows={extra.shares} month={month} options={extra.options} locale={locale} />
                ) : null
              }
              debtsPanel={
                extra.debts ? <DebtsPanel view={extra.debts} today={dateKeyOf(now)} locale={locale} /> : null
              }
              discountsPanel={
                extra.discounts ? (
                  <DiscountsPanel
                    data={extra.discounts}
                    canOpenPatient={can(ctx.member, "patients.manage", { mode: "read" })}
                    locale={locale}
                  />
                ) : null
              }
              branchesPanel={
                extra.byBranch ? <BranchMoneyPanel rows={extra.byBranch} locale={locale} /> : null
              }
            />
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
