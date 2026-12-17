"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { addDays, addMonths, weekdayOf } from "@/lib/tz";
import type { Period } from "./period";

export function DateFilter({
  month,
  period,
  today,
  tab,
}: {
  month: string;
  period?: Period;
  today: string;
  tab?: string;
}) {
  const locale = useLocale() as Locale;
  const day = (date: string) => formatDate(new Date(date + "T12:00:00Z"), locale);
  const t = useTranslations("Finance.filter");
  const start = period?.start ?? month + "-01";
  const last = addDays(addMonths(month + "-01", 1), -1);
  const end = period?.end ?? (last > today ? today : last);
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(end);
  const week = addDays(today, -["sat", "sun", "mon", "tue", "wed", "thu", "fri"].indexOf(weekdayOf(today)));
  const field =
    "min-w-0 w-full rounded-button border border-line-strong bg-surface px-2 py-2 text-base text-ink";
  const presets = [
    ["today", today],
    ["week", week],
    ["last30", addDays(today, -29)],
    ["month", null],
  ] as const;
  return (
    <form
      method="get"
      aria-label={t("label")}
      className="mb-4 flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-3 sm:p-4"
    >
      {period && (
        <p className="w-full font-medium text-sm">
          {t("applied")}{" "}
          <bdi className="num">
            {day(start)}
            {start !== end && <> – {day(end)}</>}
          </bdi>
        </p>
      )}
      {tab && <input type="hidden" name="tab" value={tab} />}
      <div className="grid min-w-0 grow basis-72 grid-cols-2 gap-2">
        <label className="grid min-w-0 gap-1 text-sm text-muted">
          {t("from")}
          <input
            type="date"
            dir="ltr"
            required
            name="from"
            min="0100-01-01"
            max={today}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={field}
          />
        </label>
        <label className="grid min-w-0 gap-1 text-sm text-muted">
          {t("to")}
          <input
            type="date"
            dir="ltr"
            required
            name="to"
            min={from}
            max={today}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className={field}
          />
        </label>
      </div>
      <button className="min-h-11 max-sm:grow rounded-button bg-brand px-4 font-medium text-white hover:bg-brand-hover">
        {t("apply")}
      </button>
      <div className="flex flex-wrap gap-1 max-sm:grow max-sm:justify-between">
        {presets.map(([key, date]) => {
          const active = date
            ? period?.start === date && period.end === today
            : !period && month === today.slice(0, 7);
          return (
            <Link
              key={key}
              aria-current={active ? "date" : undefined}
              className={`inline-flex min-h-11 items-center rounded-button px-1.5 sm:px-2.5 text-sm font-medium ${active ? "bg-brand-tint text-ink" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
              href={`/finance?${date ? `from=${date}&to=${today}` : `month=${today.slice(0, 7)}`}${tab ? "&tab=" + tab : ""}`}
            >
              {t(key)}
            </Link>
          );
        })}
      </div>
      {from && to && from > to && (
        <p role="alert" className="w-full text-sm text-red-text">
          {t("invalid")}
        </p>
      )}
    </form>
  );
}
