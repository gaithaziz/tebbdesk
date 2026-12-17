import { parsePeriod } from "@/features/finance/period";
import { dateKeyOf } from "@/lib/tz";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { allDebts } from "@/features/finance/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { Link } from "@/i18n/navigation";
import { formatDate, formatFileNo, formatMoney } from "@/lib/format";
import { withTenant } from "@/server/db";
import { grantOf } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Finance");
  return { title: t("debtsList") };
}

/** Everyone who still owes, oldest first. Each name opens the patient, where the payment is collected. */
export default function DebtsPage({ searchParams }: PageProps<"/[locale]/finance/debts">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="finance" allowed={(ctx) => grantOf(ctx.member, "finance.view")?.level === "full"}>
        {async (ctx, locale) => {
          const t = await getTranslations("Finance");
          const { month, from, to } = await searchParams;
          const period = parsePeriod(from, to, dateKeyOf(new Date()));
          const back = period
            ? `/finance?from=${period.start}&to=${period.end}`
            : typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
              ? `/finance?month=${month}`
              : "/finance";
          const now = new Date();
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const d = await withTenant(ctx.clinic.id, (tx) => allDebts(tx, actor, now));
          const m = (n: number) => formatMoney(n, locale);
          const cutoff = now.getTime() - 30 * 86_400_000;
          return (
            <Page narrow="lg">
              <PageHeader
                back={{ href: back, label: t("title") }}
                title={t("debtsList")}
                meta={m(d.totalFils)}
              />
              {d.list.length === 0 ? (
                <p className="text-muted">{t("noDebts")}</p>
              ) : (
                <div className="overflow-x-auto rounded-card border border-line bg-surface">
                  <table className="w-full min-w-[480px] text-[15px]">
                    <thead>
                      <tr className="border-b border-line-soft text-[13px] text-muted">
                        <th className="px-4 py-3 text-start font-medium">{t("debtCols.patient")}</th>
                        <th className="px-4 py-3 text-start font-medium">{t("debtCols.since")}</th>
                        <th className="px-4 py-3 text-end font-medium">{t("debtCols.owes")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.list.map((r) => (
                        <tr
                          key={r.patientId}
                          className="border-b border-line-soft last:border-0 hover:bg-surface-2"
                        >
                          <td className="px-4 py-3">
                            <Link href={`/patients?p=${r.patientId}`} className="font-medium hover:underline">
                              {r.name}
                            </Link>
                            <span className="num ms-2 text-[13px] text-muted">
                              {formatFileNo(r.fileNo, locale)}
                            </span>
                          </td>
                          <td
                            className={`num px-4 py-3 ${r.since.getTime() < cutoff ? "text-amber-text" : "text-muted"}`}
                          >
                            {formatDate(r.since, locale)}
                          </td>
                          <td className="num px-4 py-3 text-end font-medium">{m(r.fils)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
