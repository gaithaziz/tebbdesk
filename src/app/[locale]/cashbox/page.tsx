import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { CloseCashBoxForm } from "@/features/billing/close-form";
import { ReopenCashBoxForm } from "@/features/billing/reopen-form";
import { cashBoxReceipts, getCashBox } from "@/features/billing/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import { dateKeyOf } from "@/lib/tz";
import { Link } from "@/i18n/navigation";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Cashbox");
  return { title: t("title") };
}

export default function CashboxPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="cashbox" allowed={(ctx) => can(ctx.member, "cashbox.manage")}>
        {async (ctx, locale) => {
          const t = await getTranslations("Cashbox");
          const tb = await getTranslations("Billing");
          const now = new Date();
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
            discountLimitPct: ctx.member.discountLimitPct,
          };
          const { box, receipts } = await withTenant(ctx.clinic.id, async (tx) => ({
            box: await getCashBox(tx, actor, dateKeyOf(now)),
            receipts: await cashBoxReceipts(tx, actor, dateKeyOf(now)),
          }));
          const canOpenReceipt = can(ctx.member, "payments.collect", { mode: "read" });
          const m = (n: number) => formatMoney(n, locale);
          const diff = box.differenceFils;
          // Why the expected cash is less than the cash collected.
          const spentNote = box.cashSpentFils > 0 && (
            <p className="num mt-1 text-[14px] text-muted">
              {t("spentNote", { collected: m(box.totals.cash), spent: m(box.cashSpentFils) })}
            </p>
          );
          return (
            <Page narrow="md">
              <PageHeader title={t("title")} meta={formatDate(now, locale, { weekday: true })} />

              {box.closed ? (
                <section
                  className="mt-6 rounded-card border border-line bg-surface p-5"
                  aria-label={t("closedTitle")}
                >
                  <h2 className="text-[17px] font-semibold">{t("closedTitle")}</h2>
                  <dl className="mt-3 grid grid-cols-3 gap-4 text-[15px]">
                    <div>
                      <dt className="text-[13px] text-muted">{t("expected")}</dt>
                      <dd className="num font-semibold">{m(box.expectedCashFils)}</dd>
                    </div>
                    <div>
                      <dt className="text-[13px] text-muted">{t("counted")}</dt>
                      <dd className="num font-semibold">{m(box.countedCashFils ?? 0)}</dd>
                    </div>
                    <div>
                      <dt className="text-[13px] text-muted">{t("difference")}</dt>
                      <dd className={`num font-semibold ${diff ? "text-amber-text" : ""}`}>{m(diff ?? 0)}</dd>
                    </div>
                  </dl>
                  {spentNote}
                  {box.closedAt && (
                    <p className="num mt-3 text-[13px] text-muted">
                      {t("closedAt", { time: formatTime(box.closedAt, locale) })}
                    </p>
                  )}
                  {can(ctx.member, "settings.manage", { mode: "write" }) && (
                    <details>
                      <summary className="cursor-pointer py-2">{t("management")}</summary>
                      <ReopenCashBoxForm />
                    </details>
                  )}
                </section>
              ) : (
                <section
                  className="mt-6 rounded-card border border-line bg-surface p-5"
                  aria-label={t("closeTitle")}
                >
                  <h2 className="text-[17px] font-semibold">{t("closeTitle")}</h2>
                  <p className="mt-1 text-[15px] text-muted">
                    {t("expected")}:{" "}
                    <span
                      className="num font-semibold text-ink"
                      dir={box.expectedCashFils < 0 ? "ltr" : undefined}
                    >
                      {m(box.expectedCashFils)}
                    </span>
                  </p>
                  {spentNote}
                  {can(ctx.member, "cashbox.manage", { mode: "write" }) && (
                    <details>
                      <summary className="cursor-pointer py-2 font-medium">{t("close")}</summary>
                      <CloseCashBoxForm expectedFils={box.expectedCashFils} />
                    </details>
                  )}
                </section>
              )}

              <section className="rounded-card border border-line bg-surface" aria-label={t("collected")}>
                <p className="flex items-baseline justify-between border-b border-line px-4 py-3 text-[15px]">
                  {t("collected")}
                  <span className="num text-[24px] font-semibold">{m(box.collectedFils)}</span>
                </p>
                <dl className="grid grid-cols-2 sm:grid-cols-4 sm:[&>*+*]:border-s sm:[&>*+*]:border-line">
                  {(["cash", "card", "cliq", "insurance"] as const).map((k) => (
                    <div key={k} className="px-4 py-3">
                      <dt className="text-[13px] text-muted">{tb(`methods.${k}`)}</dt>
                      <dd
                        className={`num mt-1 whitespace-nowrap text-[18px] font-semibold leading-tight ${box.totals[k] === 0 ? "text-faint" : ""}`}
                      >
                        {m(box.totals[k])}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>

              <section className="mt-6" aria-label={t("receipts")}>
                <h2 className="mb-3 text-[17px] font-semibold">{t("receipts")}</h2>
                {receipts.length === 0 ? (
                  <p className="rounded-card border border-line bg-surface px-5 py-6 text-[15px] text-muted">
                    {t("receiptsEmpty")}
                  </p>
                ) : (
                  <ul className="divide-y divide-line-soft rounded-card border border-line bg-surface">
                    {receipts.map((r) => {
                      const patient = locale === "en" && r.patientNameEn ? r.patientNameEn : r.patientNameAr;
                      return (
                        <li key={r.paymentId} className="flex items-center gap-4 px-5 py-3">
                          <span className="num w-12 shrink-0 text-[14px] text-muted">
                            {formatTime(r.at, locale)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[15px] font-medium">
                              {canOpenReceipt && r.amountFils > 0 ? (
                                <Link href={`/receipts/${r.paymentId}`} className="hover:underline">
                                  {patient}
                                </Link>
                              ) : (
                                patient
                              )}
                            </p>
                            <p className="text-[13px] text-muted">
                              {r.amountFils < 0 && <span className="text-red-text-2">{t("refund")} · </span>}
                              {tb(`methods.${r.method}`)} · {t("receivedBy", { name: r.receivedByName })}
                            </p>
                          </div>
                          <span className="num whitespace-nowrap font-semibold">{m(r.amountFils)}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
