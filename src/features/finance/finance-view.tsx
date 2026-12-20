import { DateFilter } from "./date-filter";
import type { Period } from "./period";
import type React from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { PeriodNav } from "@/components/ui/period-nav";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatMonth, formatNumber } from "@/lib/format";
import { addMonths, dateKeyOf } from "@/lib/tz";
import { ExpenseForm, ReceiptControl, VoidExpenseButton } from "./expense-form";
import { Breakdown, DailyChart, YearChart } from "./finance-charts";
import { AddRecurringForm, RecurringActions } from "./recurring";
import type { FinanceMonth, MonthPoint, OwnIncome, RecurringDue, Reports } from "./service";

const section = "rounded-card border border-line bg-surface p-5";
const h2 = "text-[17px] font-semibold";

export const FINANCE_TABS = ["overview", "expenses", "debts", "discounts", "reports", "shares"] as const;
export type FinanceTab = (typeof FINANCE_TABS)[number];

async function MonthNav({ month, tab }: { month: string; locale?: Locale; tab?: FinanceTab }) {
  const t = await getTranslations("Finance.monthNav");
  const at = (k: string) => new Date(`${k}-15T12:00:00Z`);
  const thisMonth = dateKeyOf(new Date()).slice(0, 7);
  const prev = addMonths(`${month}-01`, -1).slice(0, 7);
  const next = addMonths(`${month}-01`, 1).slice(0, 7);
  const suffix = tab && tab !== "overview" ? `&tab=${tab}` : "";
  const href = (m: string) => `/finance?month=${m}${suffix}`;
  return (
    <PeriodNav
      navLabel={t("label")}
      label={formatMonth(at(month), (await getLocale()) as Locale)}
      prev={{ href: href(prev), label: t("prev") }}
      // Money has no future: stop at this month.
      next={month < thisMonth ? { href: href(next), label: t("next") } : null}
      current={month !== thisMonth ? { href: href(thisMonth), label: t("current") } : null}
    />
  );
}

/** A 12-month net line: a plain polyline, last point emphasised. Time runs left to right in both languages. */
function Spark({ points, label }: { points: MonthPoint[]; label: string }) {
  const W = 120;
  const H = 32;
  const vals = points.map((p) => p.incomeFils - p.expensesFils);
  const lo = Math.min(...vals, 0);
  const hi = Math.max(...vals, 1);
  const x = (i: number) => (i / (vals.length - 1)) * (W - 6) + 3;
  const y = (v: number) => 3 + (1 - (v - lo) / (hi - lo || 1)) * (H - 6);
  const d = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <div dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="h-8 w-28">
        <path
          d={d}
          fill="none"
          stroke="var(--brand)"
          strokeWidth="1.75"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={x(vals.length - 1)} cy={y(vals[vals.length - 1])} r="2.5" fill="var(--brand)" />
      </svg>
    </div>
  );
}

function Change({
  now,
  before,
  locale,
  good,
}: {
  now: number;
  before: number;
  locale: Locale;
  good: "up" | "down";
}) {
  if (before === 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return null;
  const bad = good === "up" ? pct < 0 : pct > 0;
  return (
    <span dir="ltr" className={`num text-[13px] ${bad ? "text-amber-text" : "text-muted"}`}>
      {pct > 0 ? "+" : "−"}
      {formatNumber(Math.abs(pct), locale)}%
    </span>
  );
}

function Tile({ label, children, warn }: { label: string; children: React.ReactNode; warn?: boolean }) {
  return (
    <div className={`px-5 py-4 ${warn ? "bg-amber-bg" : ""}`}>
      <p className="text-[14px] text-muted">{label}</p>
      {children}
    </div>
  );
}

export async function FinanceView({
  period,
  data,
  reports,
  recurring,
  locale,
  today,
  tab = "overview",
  sharesPanel = null,
  branchesPanel = null,
  debtsPanel = null,
  discountsPanel = null,
  canOpenPatient,
}: {
  period?: Period;
  data: FinanceMonth;
  reports: Reports;
  recurring: RecurringDue[];
  locale: Locale;
  today: string;
  tab?: FinanceTab;
  /** Finance › Shares (phase 7): built by the page, shown in its tab. */
  sharesPanel?: React.ReactNode;
  /** Pro with several branches: the month by branch, under Reports. */
  branchesPanel?: React.ReactNode;
  /** Debts that aren't patients': only loaded on that tab. */
  debtsPanel?: React.ReactNode;
  discountsPanel?: React.ReactNode;
  /** Balance names link to the patient only for members who can open patients (not the accountant). */
  canOpenPatient: boolean;
}) {
  const t = await getTranslations("Finance");
  const te = await getTranslations("Finance.expenses");
  const tr = await getTranslations("Finance.recurring");
  const m = (n: number) => formatMoney(n, locale);
  const query = period ? `from=${period.start}&to=${period.end}` : `month=${data.month}`;
  const net = data.incomeFils - data.expensesFils;
  const prevNet = data.prevIncomeFils - data.prevExpensesFils;
  const topDoctor = Math.max(1, ...data.byDoctor.map((d) => d.fils));
  const rate = reports.completed + reports.noShows;
  const chartLabels = {
    income: t("income"),
    expenses: t("expensesTotal"),
    net: t("net"),
  };
  const renderCloses = (closes: Reports["cashCloses"]) => (
    <ul className="flex flex-col gap-2 text-[15px]">
      {closes.map((c) => (
        <li key={c.date} className="flex justify-between gap-2">
          <span className="num text-muted">{formatDate(new Date(`${c.date}T12:00:00Z`), locale)}</span>
          <span className={`num font-medium ${c.differenceFils ? "text-amber-text" : ""}`}>
            {c.differenceFils === 0 ? t("reports.balanced") : <span dir="ltr">{m(c.differenceFils)}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
  const renderBills = (recurring: RecurringDue[]) => (
    <ul>
      {recurring.map((b) => (
        <li
          key={b.id}
          className={`flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line-soft px-5 py-3 last:border-0 ${b.active ? "" : "text-faint"}`}
        >
          <span className="num w-24 text-muted">
            {formatDate(new Date(`${b.dueDate}T12:00:00Z`), locale, { withYear: false })}
          </span>
          <span className="w-28 font-medium">{te(`categories.${b.category}`)}</span>
          <span className="min-w-0 flex-1 truncate">{b.note}</span>
          <span className="text-[13px]">
            {!b.active ? (
              tr("stopped")
            ) : b.recorded ? (
              tr("paid")
            ) : b.late ? (
              <span className="text-amber-text">{tr("late")}</span>
            ) : (
              tr("upcoming")
            )}
          </span>
          <RecurringActions id={b.id} month={data.month} active={b.active} recorded={b.recorded} />
          <span className="num w-28 text-end font-medium">{m(b.amountFils)}</span>
        </li>
      ))}
    </ul>
  );
  const chartTitle = data.days.length ? t("daily") : t("filter.monthly");
  const periodChart = (
    <section className={`${section} min-w-0 lg:col-span-2`} aria-label={chartTitle}>
      <h2 className={`${h2} mb-1`}>{chartTitle}</h2>
      {data.days.length || data.series.length ? (
        <>
          <p className="mb-3 text-[13px] text-muted">{t("hoverHint")}</p>
          {data.days.length ? (
            <DailyChart days={data.days} locale={locale} labels={chartLabels} ariaLabel={chartTitle} />
          ) : (
            <YearChart series={data.series} locale={locale} labels={chartLabels} ariaLabel={chartTitle} />
          )}
        </>
      ) : (
        <p>{t("none")}</p>
      )}
    </section>
  );
  return (
    <Page>
      <PageHeader
        title={t("title")}
        actions={!period && <MonthNav month={data.month} locale={locale} tab={tab} />}
      />

      <DateFilter key={query} month={data.month} period={period} today={today} tab={tab} />
      {period && (
        <p className="mb-4 text-sm text-muted">
          {t(tab === "shares" ? "filter.rates" : tab === "expenses" ? "filter.recurring" : "filter.scope")}
        </p>
      )}
      <nav
        aria-label={t("tabs.tabsLabel")}
        className="mb-6 hidden sm:flex flex-wrap gap-1 border-b border-line [scrollbar-width:none]"
      >
        {FINANCE_TABS.map((k) => (
          <Link
            key={k}
            href={k === "overview" ? `/finance?${query}` : `/finance?${query}&tab=${k}`}
            aria-current={tab === k ? "page" : undefined}
            className={`-mb-px shrink-0 border-b-2 px-4 py-2.5 text-[15px] ${tab === k ? "border-brand font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {t(`tabs.${k}`)}
          </Link>
        ))}
      </nav>
      <details className="mb-5 sm:hidden">
        <summary className="cursor-pointer border-b border-line py-3 font-medium">
          {t("tabs.tabsLabel")} · {t(`tabs.${tab}`)}
        </summary>
        <nav className="grid">
          {FINANCE_TABS.map((k) => (
            <Link
              key={k}
              href={k === "overview" ? `/finance?${query}` : `/finance?${query}&tab=${k}`}
              aria-current={tab === k ? "page" : undefined}
              className={`-mb-px shrink-0 border-b-2 px-4 py-2.5 text-[15px] ${tab === k ? "border-brand font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {t(`tabs.${k}`)}
            </Link>
          ))}
        </nav>
      </details>
      {(tab === "overview" || (period && tab === "reports")) && (
        <>
          {" "}
          <div className="mb-8 grid grid-cols-2 overflow-hidden rounded-card border border-line bg-surface max-lg:[&>*:nth-child(n+3)]:border-t max-lg:[&>*:nth-child(even)]:border-s max-lg:[&>*]:border-line lg:grid-cols-4 lg:[&>*+*]:border-s lg:[&>*+*]:border-line">
            <Link className="min-w-0 hover:bg-surface-2" href={`/finance?${query}&tab=reports`}>
              <Tile label={t("income")}>
                <p className="num mt-1 text-[26px] font-semibold">{m(data.incomeFils)}</p>
                <div className="flex flex-wrap items-center gap-x-3">
                  {!period && (
                    <Change now={data.incomeFils} before={data.prevIncomeFils} locale={locale} good="up" />
                  )}
                  {data.billedFils > 0 && (
                    <span className="num text-[13px] text-muted">
                      {t("billed", { amount: m(data.billedFils) })}
                    </span>
                  )}
                </div>
              </Tile>
            </Link>
            <Link className="min-w-0 hover:bg-surface-2" href={`/finance?${query}&tab=expenses`}>
              <Tile label={t("expensesTotal")}>
                <p className="num mt-1 text-[26px] font-semibold">{m(data.expensesFils)}</p>
                {!period && (
                  <Change
                    now={data.expensesFils}
                    before={data.prevExpensesFils}
                    locale={locale}
                    good="down"
                  />
                )}
              </Tile>
            </Link>
            <Link className="min-w-0 hover:bg-surface-2" href={`/finance?${query}&tab=reports`}>
              <Tile label={t("net")}>
                <p className="num mt-1 text-[26px] font-semibold">
                  <span dir={net < 0 ? "ltr" : undefined}>{m(net)}</span>
                </p>
                <div className="mt-1 flex items-center gap-3">
                  {!period && <Change now={net} before={prevNet} locale={locale} good="up" />}
                  {!period && <Spark points={data.series} label={t("trend")} />}
                </div>
              </Tile>
            </Link>
            <Link className="min-w-0 hover:bg-surface-2" href={`/finance/debts?${query}`}>
              <Tile label={t("debts")} warn={data.debts.totalFils > 0}>
                <p className="num mt-1 text-[26px] font-semibold text-amber-text">
                  {m(data.debts.totalFils)}
                </p>
                <p className="num text-[13px] text-muted">
                  {t("debtsOver", { amount: m(data.debts.overdueFils) })}
                </p>
              </Tile>
            </Link>
          </div>
          {data.prevIsPartial && (data.prevIncomeFils > 0 || data.prevExpensesFils > 0) && (
            <p className="-mt-5 mb-6 text-[13px] text-muted">{t("comparedNote")}</p>
          )}
        </>
      )}

      {tab === "overview" && (
        <div className="grid gap-4 lg:grid-cols-3">
          {periodChart}
          <div className="flex flex-col gap-4">
            <section className={section} aria-label={t("cashToday")}>
              <h2 className={h2}>{t("cashToday")}</h2>
              <p className="num mt-3 text-[24px] font-semibold">{m(data.cashToday.expectedFils)}</p>
              <p className="mt-1 text-[14px] text-muted">
                {t("cashExpected")} · {data.cashToday.closed ? t("closed") : t("open")}
              </p>
              <Link
                href="/cashbox"
                className="mt-3 inline-block text-[15px] font-medium text-brand hover:underline"
              >
                {data.cashToday.closed ? t("openCashbox") : t("closeCashbox")}
              </Link>
            </section>
          </div>
          <div className="lg:col-span-3">
            <section className={`${section}`} aria-label={t("debtsList")}>
              <h2 className={`${h2} mb-3`}>{t("debtsList")}</h2>
              {data.debts.list.length === 0 ? (
                <p className="text-muted">{t("noDebts")}</p>
              ) : (
                <table className="w-full text-[15px]">
                  <tbody>
                    {data.debts.list.slice(0, 3).map((r, i) => (
                      <tr key={r.patientId} className="border-b border-line-soft last:border-0">
                        <td className="py-2.5">
                          {canOpenPatient ? (
                            <Link href={`/patients?p=${r.patientId}`} className="hover:underline">
                              {r.name}
                            </Link>
                          ) : (
                            r.name
                          )}
                        </td>
                        <td className={`num py-2.5 text-muted ${i === 0 ? "text-amber-text" : ""}`}>
                          {t("since", { date: formatDate(r.since, locale) })}
                        </td>
                        <td className="num py-2.5 text-end font-medium">{m(r.fils)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {data.debts.list.length > 0 && (
                <Link
                  href={`/finance/debts?${query}`}
                  className="mt-3 inline-block text-[15px] font-medium text-brand hover:underline"
                >
                  {t("allDebts")}
                </Link>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === "expenses" && (
        <>
          <section className="mt-6 first:mt-0" aria-label={te("title")}>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className={h2}>{te("title")}</h2>
              <div className="ms-auto">
                <ExpenseForm today={today} />
              </div>
            </div>
            <p className="num text-lg font-semibold">{m(data.expensesFils)}</p>
          </section>{" "}
          <section className="mt-6 first:mt-0" aria-label={tr("title")}>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className={h2}>
                {tr("title")} · {formatMonth(new Date(data.month + "-15T12:00:00Z"), locale)}
              </h2>
              <div className="ms-auto">
                <AddRecurringForm />
              </div>
            </div>
            <Card>
              {recurring.length === 0 ? (
                <p className="px-6 py-8 text-center text-muted">{tr("empty")}</p>
              ) : (
                <>
                  {renderBills(recurring.filter((b) => b.active && !b.recorded))}
                  {recurring.some((b) => !b.active || b.recorded) && (
                    <details>
                      <summary className="cursor-pointer p-4">{tr("previous")}</summary>
                      {renderBills(recurring.filter((b) => !b.active || b.recorded))}
                    </details>
                  )}
                </>
              )}
            </Card>
          </section>
          <section className="mt-6">
            {" "}
            {data.expensesTaxFils > 0 && (
              <p className="mb-2 text-[14px] text-muted">
                {te("monthTax", { amount: m(data.expensesTaxFils) })}
              </p>
            )}
            <Card>
              {data.recentExpenses.length === 0 ? (
                <p className="px-6 py-8 text-center text-muted">{te("empty")}</p>
              ) : (
                <ul>
                  {data.recentExpenses.map((e) => (
                    <li
                      key={e.id}
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line-soft px-5 py-3 last:border-0"
                    >
                      <span className="num w-24 text-muted">
                        {formatDate(new Date(`${e.date}T12:00:00Z`), locale)}
                      </span>
                      <span className="w-28 font-medium">{te(`categories.${e.category}`)}</span>
                      <span className="min-w-0 flex-1 truncate text-muted">
                        {[e.fromCash ? te("fromCashTag") : null, e.note].filter(Boolean).join(" · ")}
                      </span>
                      {!e.voided && <ReceiptControl expenseId={e.id} receiptFileId={e.receiptFileId} />}
                      {e.voided ? (
                        <span className="text-[13px] text-faint">{te("voided")}</span>
                      ) : (
                        <VoidExpenseButton id={e.id} />
                      )}
                      <span className="flex flex-col items-end">
                        <span className={`num font-medium ${e.voided ? "text-faint line-through" : ""}`}>
                          {m(e.amountFils)}
                        </span>
                        {e.taxFils > 0 && (
                          <span className="num text-[12px] text-muted">
                            {te("taxIncluded", { amount: m(e.taxFils) })}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        </>
      )}

      {tab === "debts" && debtsPanel}
      {tab === "discounts" && discountsPanel}
      {tab === "shares" && sharesPanel}
      {tab === "reports" && (
        <>
          <div className="mb-5 flex justify-end">
            {" "}
            <a
              href={`/api/finance/export?${query}`}
              className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
            >
              {t("export")}
            </a>
          </div>
          <div className="mb-5 grid gap-4 lg:grid-cols-3">
            {" "}
            {period ? (
              periodChart
            ) : (
              <section className={`${section} lg:col-span-2`} aria-label={t("yearTitle")}>
                <h2 className={`${h2} mb-1`}>{t("yearTitle")}</h2>
                <p className="mb-3 text-[13px] text-muted">{t("hoverHint")}</p>
                <YearChart
                  series={data.series}
                  locale={locale}
                  labels={chartLabels}
                  ariaLabel={t("yearTitle")}
                />
              </section>
            )}
            <div className="flex flex-col gap-4">
              <section className={section} aria-label={t("byMethod")}>
                <h2 className={`${h2} mb-3`}>{t("byMethod")}</h2>
                <Breakdown
                  parts={data.byMethod.map((p) => ({
                    key: p.method,
                    label: t.has(`methods.${p.method}`) ? t(`methods.${p.method}`) : p.method,
                    fils: p.fils,
                  }))}
                  locale={locale}
                  empty={t("none")}
                  ariaLabel={t("byMethod")}
                />
              </section>
              <section className={section} aria-label={t("byCategory")}>
                <h2 className={`${h2} mb-3`}>{t("byCategory")}</h2>
                <Breakdown
                  parts={data.byCategory.map((p) => ({
                    key: p.category,
                    label: te(`categories.${p.category}`),
                    fils: p.fils,
                  }))}
                  locale={locale}
                  empty={t("none")}
                  ariaLabel={t("byCategory")}
                />
              </section>
            </div>
            <section className={section} aria-label={t("byDoctor")}>
              <h2 className={`${h2} mb-3`}>{t("byDoctor")}</h2>
              <p className="mb-3 text-[13px] text-muted">{t("byDoctorNote")}</p>
              {data.byDoctor.length === 0 ? (
                <p className="text-muted">{t("none")}</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {data.byDoctor.map((d) => (
                    <li key={d.memberId ?? "other"}>
                      <div className="flex justify-between gap-2 text-[15px]">
                        <span>{d.name ?? t("otherLines")}</span>
                        <span className="num font-medium">{m(d.fils)}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                        <div
                          className="h-1.5 rounded-full bg-brand"
                          style={{ width: `${(d.fils / topDoctor) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          {branchesPanel}
        </>
      )}
      {tab === "reports" && (
        <section aria-label={t("reports.title")}>
          <div className="grid gap-4 lg:grid-cols-3">
            <div className={section}>
              <h3 className="mb-3 font-medium">{t("reports.visits")}</h3>
              <dl className="grid grid-cols-3 gap-3 text-[15px]">
                <div>
                  <dt className="text-[13px] text-muted">{t("reports.completed")}</dt>
                  <dd className="num text-[20px] font-semibold">{formatNumber(reports.completed, locale)}</dd>
                </div>
                <div>
                  <dt className="text-[13px] text-muted">{t("reports.noShowRate")}</dt>
                  <dd className="num text-[20px] font-semibold">
                    {rate ? (
                      <span dir="ltr">
                        {formatNumber(Math.round((reports.noShows / rate) * 100), locale)}%
                      </span>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-[13px] text-muted">{t("reports.newPatients")}</dt>
                  <dd className="num text-[20px] font-semibold">
                    {formatNumber(reports.newPatients, locale)}
                  </dd>
                </div>
              </dl>
            </div>
            <div className={section}>
              <h3 className="mb-1 font-medium">{t("reports.byService")}</h3>
              <p className="mb-3 text-[13px] text-muted">{t("byDoctorNote")}</p>
              {reports.byService.length === 0 ? (
                <p className="text-muted">{t("none")}</p>
              ) : (
                <ul className="flex flex-col gap-2 text-[15px]">
                  {reports.byService.map((s) => (
                    <li key={s.name} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">
                        {s.name} <span className="num text-muted">×{formatNumber(s.qty, locale)}</span>
                      </span>
                      <span className="num font-medium">{m(s.fils)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className={section}>
              <h3 className="mb-3 font-medium">{t("reports.closes")}</h3>
              {reports.cashCloses.length === 0 ? (
                <p className="text-muted">{t("none")}</p>
              ) : (
                <>
                  {renderCloses(reports.cashCloses.filter((c) => c.differenceFils !== 0))}
                  {reports.cashCloses.some((c) => !c.differenceFils) && (
                    <details>
                      <summary className="cursor-pointer py-3">{t("reports.balanced")}</summary>
                      {renderCloses(reports.cashCloses.filter((c) => !c.differenceFils))}
                    </details>
                  )}
                </>
              )}
            </div>
          </div>
        </section>
      )}
    </Page>
  );
}

/** The doctor's view: only their own visits' revenue for the month. */
export async function OwnIncomeView({
  period,
  today,
  own,
  share = null,
  locale,
}: {
  period?: Period;
  today: string;
  own: OwnIncome;
  /** The practitioner's own share this month, when the clinic set them a rate (phase 7). */
  share?: { collectedFils: number; shareFils: number } | null;
  locale: Locale;
}) {
  const t = await getTranslations("Finance");
  return (
    <Page narrow="md">
      <PageHeader title={t("ownTitle")} actions={!period && <MonthNav month={own.month} locale={locale} />} />
      <DateFilter
        key={period ? period.start + period.end : own.month}
        month={own.month}
        period={period}
        today={today}
      />
      <div className="rounded-card border border-line bg-surface p-6">
        <p className="text-[14px] text-muted">{t("ownIncome")}</p>
        <p className="num mt-1 text-[32px] font-semibold">{formatMoney(own.fils, locale)}</p>
        <p className="num mt-1 text-[15px] text-muted">
          {t("ownVisits", { n: formatNumber(own.visits, locale) })}
        </p>
        <p className="mt-4 text-[13px] text-muted">{t("byDoctorNote")}</p>
      </div>
      {share && (
        <div className="mt-4 rounded-card border border-line bg-surface p-6">
          <p className="text-[14px] text-muted">{t("shares.yourShare")}</p>
          <p className="num mt-1 text-[32px] font-semibold">{formatMoney(share.shareFils, locale)}</p>
          <p className="num mt-1 text-[15px] text-muted">
            {t("shares.ofCollected", { amount: formatMoney(share.collectedFils, locale) })}
          </p>
        </div>
      )}
    </Page>
  );
}
