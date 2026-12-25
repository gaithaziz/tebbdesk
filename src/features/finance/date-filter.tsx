"use client";

import { DateInput } from "@/components/ui/date-input";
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
  const isPreset = (date: string | null) =>
    date ? period?.start === date && period.end === today : !period && month === today.slice(0, 7);
  // A range of someone's own choosing keeps its dates in sight.
  const custom = Boolean(period) && !presets.some(([, date]) => isPreset(date));
  return (
    <form
      method="get"
      aria-label={t("label")}
      className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line bg-surface px-3 py-2"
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
      <div className="flex flex-wrap gap-1 max-sm:w-full max-sm:justify-between">
        {presets.map(([key, date]) => {
          const active = isPreset(date);
          return (
            <Link
              key={key}
              aria-current={active ? "date" : undefined}
              className={`inline-flex min-h-11 items-center rounded-button px-2 sm:px-3 text-sm font-medium ${active ? "bg-brand-tint text-ink" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
              href={`/finance?${date ? `from=${date}&to=${today}` : `month=${today.slice(0, 7)}`}${tab ? "&tab=" + tab : ""}`}
            >
              {t(key)}
            </Link>
          );
        })}
      </div>
      <details open={custom} className="group min-w-0 open:basis-full">
        <summary className="inline-flex min-h-11 cursor-pointer items-center px-2 text-sm font-medium text-brand">
          {t("custom")}
        </summary>
        <div className="flex flex-wrap items-center gap-3 pb-1">
          <div className="grid min-w-0 grow basis-72 grid-cols-2 gap-2">
            <label className="grid min-w-0 gap-1 text-sm text-muted">
              {t("from")}
              <DateInput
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
              <DateInput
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
          {from && to && from > to && (
            <p role="alert" className="w-full text-sm text-red-text">
              {t("invalid")}
            </p>
          )}
        </div>
      </details>
    </form>
  );
}
