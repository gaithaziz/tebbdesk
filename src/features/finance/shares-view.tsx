import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { formatMonth, formatMoney, formatNumber } from "@/lib/format";
import { ShareRateForm } from "./share-rate-form";
import type { BranchMoney, ShareRow } from "./shares";

const section = "rounded-card border border-line bg-surface";
const pct = (bp: number, locale: Locale) =>
  `${new Intl.NumberFormat(locale === "ar" ? "ar-JO-u-nu-arab" : "en", { maximumFractionDigits: 2 }).format(bp / 100)}٪`;

/** Finance › Shares: each practitioner's collected money and share for the month, and the rate form. */
export async function SharesPanel({
  rows,
  month,
  options,
  locale,
}: {
  rows: ShareRow[];
  month: string;
  options: { people: { id: string; name: string }[]; services: { id: string; name: string }[] };
  locale: Locale;
}) {
  const t = await getTranslations("Finance.shares");
  const m = (f: number) => formatMoney(f, locale);
  const total = rows.reduce((s, r) => s + r.shareFils, 0);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section className={`${section} min-w-0 lg:col-span-2`} aria-label={t("title")}>
        <div className="overflow-x-auto rounded-t-card">
          <table className="w-full text-[15px] max-sm:[&_td]:px-1.5 max-sm:[&_th]:px-1.5">
            <thead>
              <tr className="border-b border-line-soft text-[13px] text-muted">
                <th className="px-5 py-3 text-start font-normal">{t("practitioner")}</th>
                <th className="px-3 py-3 text-end font-normal">{t("collected")}</th>
                <th className="px-3 py-3 text-end font-normal">{t("rate")}</th>
                <th className="px-5 py-3 text-end font-normal">{t("share")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {rows.map((r) => (
                <tr key={r.memberId}>
                  <td className="px-5 py-3">
                    <span className="font-medium">{r.name}</span>
                    {r.overrides.length > 0 && (
                      <span className="block text-[13px] text-muted">
                        {r.overrides.map((o) => `${o.serviceName} ${pct(o.bp, locale)}`).join(" · ")}
                      </span>
                    )}
                  </td>
                  <td className="num px-3 py-3 text-end">{m(r.collectedFils)}</td>
                  <td className="num px-3 py-3 text-end text-muted">
                    {r.baseBp === null ? t("noRate") : pct(r.baseBp, locale)}
                  </td>
                  <td className="num px-5 py-3 text-end font-medium">{m(r.shareFils)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-line">
                <td className="px-5 py-3 text-muted" colSpan={3}>
                  {t("total")}
                </td>
                <td className="num px-5 py-3 text-end font-semibold">{m(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="border-t border-line-soft px-5 py-3 text-[13px] text-muted">{t("note")}</p>
      </section>
      <details className={`${section} p-5`}>
        <summary className="cursor-pointer mb-4 font-semibold">
          {t("setRate")} · {formatMonth(new Date(month + "-15T12:00:00Z"), locale)}
        </summary>
        <ShareRateForm month={month} options={options} />
      </details>
    </div>
  );
}

/** Finance › Reports, Pro with several branches: the month by branch. */
export async function BranchMoneyPanel({ rows, locale }: { rows: BranchMoney[]; locale: Locale }) {
  const t = await getTranslations("Finance.branches");
  const m = (f: number) => formatMoney(f, locale);
  const max = Math.max(1, ...rows.map((r) => r.collectedFils));
  return (
    <section className={`${section} mt-4 p-5`} aria-label={t("title")}>
      <h3 className="mb-4 font-medium">{t("title")}</h3>
      <ul className="flex flex-col gap-4">
        {rows.map((r) => (
          <li key={r.branchId}>
            <div className="flex flex-wrap items-baseline justify-between gap-3 text-[15px]">
              <span className="font-medium">{r.name}</span>
              <span className="num text-muted">
                {t("line", { visits: formatNumber(r.visits, locale), billed: m(r.visitsFils) })}
              </span>
              <span className="num font-medium">{m(r.collectedFils)}</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-surface-2" aria-hidden>
              <div
                className="h-full rounded-full bg-brand"
                style={{ width: `${Math.round((r.collectedFils / max) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
