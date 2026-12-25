"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { CollectDialog } from "@/features/billing/collect-dialog";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { matches } from "@/lib/fold";
import { formatDate, formatFileNo, formatMoney } from "@/lib/format";
import { patientHref } from "@/lib/return-to";

type Row = { patientId: string; name: string; fileNo: number; since: Date; fils: number };

/** Everyone who owes, with a filter by name or file number. Typed names stay in the browser, never in the address. */
export function BalanceList({
  rows,
  overdueBefore,
  canCollect,
  canOpenPatient,
}: {
  rows: Row[];
  /** Older than this turns amber. */
  overdueBefore: Date;
  canCollect: boolean;
  canOpenPatient: boolean;
}) {
  const t = useTranslations("Finance");
  const tb = useTranslations("Billing");
  const locale = useLocale() as Locale;
  const [q, setQ] = useState("");
  const shown = rows.filter((r) => matches(`${r.name} ${r.fileNo} ${formatFileNo(r.fileNo, locale)}`, q));
  return (
    <>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("searchBalances")}
        aria-label={t("searchBalances")}
        className="mb-4 w-full rounded-button border border-line-strong bg-surface px-3 py-2.5 focus:border-brand sm:max-w-sm"
      />
      <p role="status" className={shown.length ? "sr-only" : "text-muted"}>
        {shown.length ? "" : t("searchNone")}
      </p>
      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full text-[15px]">
            <thead>
              <tr className="border-b border-line-soft text-[13px] text-muted">
                <th className="px-4 py-3 text-start font-medium">{t("debtCols.patient")}</th>
                <th className="px-4 py-3 text-start font-medium max-sm:hidden">{t("debtCols.since")}</th>
                <th className="px-4 py-3 text-end font-medium">{t("debtCols.owes")}</th>
                {canCollect && (
                  <th className="px-4 py-3">
                    <span className="sr-only">{tb("collect")}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.patientId} className="border-b border-line-soft last:border-0 hover:bg-surface-2">
                  <td className="px-4 py-3">
                    {canOpenPatient ? (
                      <Link
                        href={patientHref(r.patientId, { back: "/finance/debts" })}
                        className="font-medium hover:underline"
                      >
                        {r.name}
                      </Link>
                    ) : (
                      <span className="font-medium">{r.name}</span>
                    )}
                    <span className="num ms-2 text-[13px] text-muted">{formatFileNo(r.fileNo, locale)}</span>
                  </td>
                  <td
                    className={`num px-4 py-3 max-sm:hidden ${r.since < overdueBefore ? "text-amber-text" : "text-muted"}`}
                  >
                    {formatDate(r.since, locale)}
                  </td>
                  <td className="num px-4 py-3 text-end font-medium whitespace-nowrap">
                    {formatMoney(r.fils, locale)}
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
    </>
  );
}
