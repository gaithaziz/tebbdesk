import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney } from "@/lib/format";
import { DEBT_DIRECTIONS, type DebtDirection } from "@/server/db/schema/billing";
import { AddDebtForm, PayDebtForm, ReasonAction } from "./debt-forms";
import type { DebtRowView, DebtsView } from "./debts";

const day = (d: string, locale: Locale) => formatDate(new Date(`${d}T12:00:00Z`), locale);
const jd = (fils: number) => (fils / 1000).toFixed(3);

/** Finance › Debts: what the clinic owes and what others (not patients) owe it, with payments against each. */
export async function DebtsPanel({
  view,
  today,
  locale,
}: {
  view: DebtsView;
  today: string;
  locale: Locale;
}) {
  const t = await getTranslations("Finance.otherDebts");
  const m = (f: number) => formatMoney(f, locale);
  return (
    <>
      <div className="mb-6 grid grid-cols-2 overflow-hidden rounded-card border border-line bg-surface [&>*+*]:border-s [&>*+*]:border-line">
        {DEBT_DIRECTIONS.map((dir) => {
          const tot = view.totals[dir];
          return (
            <div key={dir} className={`px-5 py-4 ${tot.overdueFils > 0 ? "bg-amber-bg" : ""}`}>
              <p className="text-[14px] text-muted">{t(`total.${dir}`)}</p>
              <p className="num mt-1 text-[26px] font-semibold">{m(tot.remainingFils)}</p>
              <p className={`num text-[13px] ${tot.overdueFils > 0 ? "text-amber-text" : "text-muted"}`}>
                {t("overdueTotal", { amount: m(tot.overdueFils) })}
              </p>
            </div>
          );
        })}
      </div>
      {DEBT_DIRECTIONS.map((dir) => (
        <DebtSection key={dir} direction={dir} rows={view[dir]} today={today} locale={locale} />
      ))}
      <p className="mt-4 text-[13px] text-muted">{t("note")}</p>
    </>
  );
}

async function DebtSection({
  direction,
  rows,
  today,
  locale,
}: {
  direction: DebtDirection;
  rows: DebtRowView[];
  today: string;
  locale: Locale;
}) {
  const t = await getTranslations("Finance.otherDebts");
  const te = await getTranslations("Finance.expenses");
  const m = (f: number) => formatMoney(f, locale);
  return (
    <section className="mt-6 first:mt-0" aria-label={t(`title.${direction}`)}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-[17px] font-semibold">{t(`title.${direction}`)}</h2>
        <div className="ms-auto">
          <AddDebtForm direction={direction} />
        </div>
      </div>
      <Card>
        {rows.length === 0 ? (
          <p className="px-6 py-8 text-center text-muted">{t(`empty.${direction}`)}</p>
        ) : (
          <ul>
            {rows.map((d) => {
              const open = d.remainingFils > 0;
              return (
                <li
                  key={d.id}
                  className={`flex flex-col gap-2 border-b border-line-soft px-5 py-3 last:border-0 ${open ? "" : "text-muted"}`}
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="min-w-0 font-medium">{d.party}</span>
                    {d.category && (
                      <span className="text-[13px] text-muted">{te(`categories.${d.category}`)}</span>
                    )}
                    {d.note && (
                      <span className="min-w-0 flex-1 truncate text-[14px] text-muted">{d.note}</span>
                    )}
                    <span className="ms-auto flex flex-col items-end">
                      <span className="num font-medium">{open ? m(d.remainingFils) : null}</span>
                      <span className="num text-[12px] text-muted">
                        {d.cancelled
                          ? t("cancelled")
                          : open
                            ? t("leftOf", { amount: m(d.amountFils) })
                            : t("settled", { amount: m(d.amountFils) })}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                    {d.dueDate && (
                      <span className={`num ${d.overdue ? "font-medium text-amber-text" : "text-muted"}`}>
                        {t(d.overdue ? "overdueSince" : "due", { date: day(d.dueDate, locale) })}
                      </span>
                    )}
                    {open && (
                      <PayDebtForm
                        debtId={d.id}
                        direction={direction}
                        remaining={jd(d.remainingFils)}
                        today={today}
                      />
                    )}
                    {!d.cancelled && open && <ReasonAction id={d.id} kind="cancelDebt" />}
                  </div>
                  {d.payments.length > 0 && (
                    <details>
                      <summary className="cursor-pointer py-2">{t("history")}</summary>
                      <ul className="flex flex-col gap-1 border-s-2 border-line ps-3 text-[13px]">
                        {d.payments.map((p) => (
                          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
                            <span className="num">{day(p.date, locale)}</span>
                            <span className={`num ${p.voided ? "line-through" : "text-ink"}`}>
                              {m(p.amountFils)}
                            </span>
                            {p.voided ? (
                              <span className="text-muted">{te("voided")}</span>
                            ) : (
                              <ReasonAction id={p.id} kind="voidPayment" />
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </section>
  );
}
