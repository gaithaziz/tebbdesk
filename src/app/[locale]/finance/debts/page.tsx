import { parsePeriod } from "@/features/finance/period";
import { dateKeyOf } from "@/lib/tz";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { CollectDialog } from "@/features/billing/collect-dialog";
import { allDebts } from "@/features/finance/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { Link } from "@/i18n/navigation";
import { formatDate, formatFileNo, formatMoney } from "@/lib/format";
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
          const canCollect = can(ctx.member, "payments.collect", { mode: "write" });
          const canOpenPatient = can(ctx.member, "patients.manage", { mode: "read" });
          const tb = await getTranslations("Billing");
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
                  <table className="w-full text-[15px]">
                    <thead>
                      <tr className="border-b border-line-soft text-[13px] text-muted">
                        <th className="px-4 py-3 text-start font-medium">{t("debtCols.patient")}</th>
                        <th className="px-4 py-3 text-start font-medium max-sm:hidden">
                          {t("debtCols.since")}
                        </th>
                        <th className="px-4 py-3 text-end font-medium">{t("debtCols.owes")}</th>
                        {canCollect && (
                          <th className="px-4 py-3">
                            <span className="sr-only">{tb("collect")}</span>
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {d.list.map((r) => (
                        <tr
                          key={r.patientId}
                          className="border-b border-line-soft last:border-0 hover:bg-surface-2"
                        >
                          <td className="px-4 py-3">
                            {canOpenPatient ? (
                              <Link
                                href={`/patients?p=${r.patientId}`}
                                className="font-medium hover:underline"
                              >
                                {r.name}
                              </Link>
                            ) : (
                              <span className="font-medium">{r.name}</span>
                            )}
                            <span className="num ms-2 text-[13px] text-muted">
                              {formatFileNo(r.fileNo, locale)}
                            </span>
                          </td>
                          <td
                            className={`num px-4 py-3 max-sm:hidden ${r.since.getTime() < cutoff ? "text-amber-text" : "text-muted"}`}
                          >
                            {formatDate(r.since, locale)}
                          </td>
                          <td className="num whitespace-nowrap px-4 py-3 text-end font-medium">
                            {m(r.fils)}
                          </td>
                          {canCollect && (
                            // No text alignment on the cell: the payment window inside it would inherit it.
                            <td className="px-4 py-2">
                              <div className="flex justify-end">
                                <CollectDialog
                                  patientId={r.patientId}
                                  triggerClassName="whitespace-nowrap rounded-button border border-line-strong px-3 py-1.5 text-[14px] font-medium hover:bg-surface-2"
                                />
                              </div>
                            </td>
                          )}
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
