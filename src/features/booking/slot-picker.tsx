"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatTime } from "@/lib/format";
import { minutesOfDay, localToUtc } from "@/lib/tz";

type Day = { day: string; free: string[]; taken: string[] };

/**
 * Day strip and time grid for one service (and optionally one practitioner), fed by the public slots API. Only open times
 * are listed; nothing about other patients is ever exposed.
 */
export function SlotPicker({
  serviceId,
  extraServiceIds = [],
  bundleId = null,
  practitionerId,
  branchId = null,
  value,
  onPick,
}: {
  serviceId: string;
  extraServiceIds?: string[];
  bundleId?: string | null;
  practitionerId: string | null;
  branchId?: string | null;
  value: string | null;
  onPick: (startIso: string | null) => void;
}) {
  const t = useTranslations("Book");
  const locale = useLocale() as Locale;
  const [days, setDays] = useState<string[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [grid, setGrid] = useState<Day | null>(null);
  const [failed, setFailed] = useState(false);

  const more = extraServiceIds.map((id) => `&extra=${id}`).join("");
  const qs = (extra = "") =>
    `/api/book/slots?service=${serviceId}${more}${practitionerId ? `&practitioner=${practitionerId}` : ""}${branchId ? `&branch=${branchId}` : ""}${bundleId ? `&bundle=${bundleId}` : ""}${extra}`;

  useEffect(() => {
    let cancelled = false;
    fetch(qs())
      .then((r) => r.json())
      .then((j: { ok: boolean; days?: string[] }) => {
        if (cancelled) return;
        if (!j.ok || !j.days) return setFailed(true);
        setDays(j.days);
        setDay(j.days[0] ?? null);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, more, practitionerId]);

  useEffect(() => {
    if (!day) return;
    let cancelled = false;
    fetch(qs(`&day=${day}`))
      .then((r) => r.json())
      .then(
        (j: { ok: boolean; free: string[]; taken: string[] }) =>
          !cancelled && (j.ok ? setGrid({ day, free: j.free, taken: j.taken }) : setFailed(true)),
      )
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, serviceId, more, practitionerId]);

  if (failed)
    return (
      <p role="alert" className="text-[15px] text-red-text-2">
        {t("slotsError")}
      </p>
    );
  if (days === null) return <p className="text-muted">{t("loadingSlots")}</p>;
  if (days.length === 0) return <p className="text-muted">{t("noDays")}</p>;

  const noon = (d: string) => localToUtc(d, 12 * 60);
  // A grid for another day is stale: show "loading" until this day's arrives.
  const current = grid && grid.day === day ? grid : null;
  // Only open times: a wall of struck-through slots hides the few that are free.
  const all = current ? current.free.map((s) => ({ s, taken: false })) : [];
  all.sort((a, b) => a.s.localeCompare(b.s));

  return (
    <div className="flex flex-col gap-4">
      <div
        role="listbox"
        aria-label={t("pickDay")}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
      >
        {days.map((d) => (
          <button
            key={d}
            type="button"
            role="option"
            aria-selected={d === day}
            onClick={() => {
              if (day !== d) {
                onPick(null);
                setDay(d);
              }
            }}
            className={`flex min-h-16 min-w-16 shrink-0 flex-col items-center justify-center rounded-card border px-3 py-2 ${d === day ? "border-brand bg-brand text-white" : "border-line-strong bg-surface hover:bg-surface-2"}`}
          >
            <span className="text-[13px] opacity-80">
              {new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "Asia/Amman" }).format(noon(d))}
            </span>
            <span className="num text-[16px] font-semibold">
              {formatDate(noon(d), locale, { withYear: false })}
            </span>
          </button>
        ))}
      </div>
      {current === null ? (
        <p className="text-muted">{t("loadingSlots")}</p>
      ) : all.length === 0 ? (
        <p className="text-muted">{t("noTimes")}</p>
      ) : (
        <div role="listbox" aria-label={t("pickTime")} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {[true, false].map((morning) => {
            const times = all.filter(({ s }) => minutesOfDay(new Date(s)) < 720 === morning);
            return (
              times.length > 0 && (
                <div
                  className="contents"
                  key={String(morning)}
                  role="group"
                  aria-label={t(morning ? "morning" : "afternoon")}
                >
                  <span className="col-span-full text-sm text-muted">
                    {t(morning ? "morning" : "afternoon")}
                  </span>
                  {times.map(({ s, taken }) => (
                    <button
                      key={s}
                      type="button"
                      role="option"
                      aria-selected={s === value}
                      disabled={taken}
                      onClick={() => onPick(s)}
                      className={`num min-h-11 rounded-button border px-2 py-2 text-[16px] ${
                        taken
                          ? "cursor-not-allowed border-line text-faint line-through"
                          : s === value
                            ? "border-brand bg-brand text-white"
                            : "border-line-strong bg-surface hover:bg-surface-2"
                      }`}
                    >
                      {formatTime(new Date(s), locale, { suffix: true })}
                    </button>
                  ))}
                </div>
              )
            );
          })}
        </div>
      )}
    </div>
  );
}
