"use client";

import { DateInput } from "@/components/ui/date-input";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber, formatTime } from "@/lib/format";
import { addDays, dateKeyOf, minutesOfDay, parseHm, weekdayOf, type WeekdayKey } from "@/lib/tz";
import { previewScheduleAction } from "./actions";
import { SCHEDULE_MAX_SESSIONS, SCHEDULE_MAX_WEEKS, type ScheduleDay, type ScheduleEnd } from "./schedule";

const WEEK: WeekdayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const field = "rounded-button border border-line-strong px-3 py-2 text-start focus:border-brand";

/** What the booking dialog sends with a schedule. `count` is how many visits are ticked. */
export type ScheduleValue = { days: ScheduleDay[]; end: ScheduleEnd; skip: string[]; count: number };

type Visit = { startsAt: string; problem: "overlap" | "blocked" | "room_busy" | null; reason?: string };

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The weekday's name in the page language (2031-01-05 is a Sunday). */
function dayName(day: WeekdayKey, locale: Locale) {
  const date = new Date(Date.UTC(2031, 0, 5 + WEEK.indexOf(day), 12));
  return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(date);
}

/**
 * The «on set days of the week» part of the booking dialog: the days (each with its own time, the first visit's day
 * fixed to the time picked above), when the schedule ends, and a preview of every visit with its clash. Clashing
 * visits start unticked; staff can untick any other. Nothing is saved here.
 */
export function ScheduleEditor({
  start,
  serviceId,
  extraServiceIds,
  practitionerId,
  roomId,
  onChange,
}: {
  /** The first visit (ISO), chosen above. */
  start: string;
  serviceId: string;
  extraServiceIds: string[];
  practitionerId: string;
  roomId: string | null;
  onChange: (value: ScheduleValue | null) => void;
}) {
  const t = useTranslations("Appointments.new.schedule");
  const locale = useLocale() as Locale;
  const first = new Date(start);
  const firstDate = dateKeyOf(first);
  const firstDay = weekdayOf(firstDate);
  const firstTime = hm(minutesOfDay(first));

  const [times, setTimes] = useState<Partial<Record<WeekdayKey, string>>>({});
  const [endKind, setEndKind] = useState<ScheduleEnd["kind"]>("weeks");
  const [weeks, setWeeks] = useState(4);
  const [sessions, setSessions] = useState(12);
  const [until, setUntil] = useState(addDays(firstDate, 27));
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [skip, setSkip] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);

  const days: ScheduleDay[] = Object.entries(times).flatMap(([day, time]) =>
    day !== firstDay && time && /^\d{2}:\d{2}$/.test(time)
      ? [{ day: day as WeekdayKey, minutes: parseHm(time) }]
      : [],
  );
  const end: ScheduleEnd =
    endKind === "weeks"
      ? { kind: "weeks", weeks }
      : endKind === "sessions"
        ? { kind: "sessions", sessions }
        : { kind: "until", until };
  const rule = JSON.stringify({ start, serviceId, extraServiceIds, practitionerId, roomId, days, end });

  // A new rule: check every visit against the calendar; the clashing ones start unticked.
  useEffect(() => {
    let cancelled = false;
    const handle = setTimeout(async () => {
      const res = await previewScheduleAction({ ...JSON.parse(rule), startsAt: start });
      if (cancelled) return;
      if (res.ok && "visits" in res) {
        setVisits(res.visits);
        setSkip(res.visits.filter((v) => v.problem).map((v) => dateKeyOf(new Date(v.startsAt))));
        setFailed(false);
      } else {
        setVisits(null);
        setFailed(true);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [rule, start]);

  const count = visits ? visits.filter((v) => !skip.includes(dateKeyOf(new Date(v.startsAt)))).length : 0;
  const needsReview = (v: Visit) => Boolean(v.problem) || skip.includes(dateKeyOf(new Date(v.startsAt)));
  const value = JSON.stringify({ days, end, skip, count });
  useEffect(() => {
    onChange(visits ? (JSON.parse(value) as ScheduleValue) : null);
  }, [value, visits, onChange]);

  const problemText = (v: Visit) =>
    v.problem === "blocked"
      ? v.reason
        ? t("problemBlockedReason", { reason: v.reason })
        : t("problemBlocked")
      : v.problem === "room_busy"
        ? t("problemRoom")
        : t("problemDoctor");

  return (
    <div className="flex flex-col gap-4 rounded-control border border-line p-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[13px] text-muted">{t("days")}</legend>
        {WEEK.map((day) => {
          const isFirst = day === firstDay;
          const on = isFirst || times[day] !== undefined;
          return (
            <div key={day} className="flex min-h-10 items-center gap-3">
              <label className="flex flex-1 items-center gap-2">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={isFirst}
                  onChange={(e) =>
                    setTimes((all) => {
                      const next = { ...all };
                      if (e.target.checked) next[day] = firstTime;
                      else delete next[day];
                      return next;
                    })
                  }
                  className="size-4"
                />
                <span>{dayName(day, locale)}</span>
                {isFirst && <span className="text-[13px] text-muted">{t("firstDay")}</span>}
              </label>
              {on && (
                <input
                  type="time"
                  dir="ltr"
                  aria-label={t("time", { day: dayName(day, locale) })}
                  value={isFirst ? firstTime : times[day]}
                  disabled={isFirst}
                  onChange={(e) => setTimes((all) => ({ ...all, [day]: e.target.value }))}
                  className={`${field} num w-32 disabled:bg-surface-2 disabled:text-muted`}
                />
              )}
            </div>
          );
        })}
      </fieldset>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[13px] text-muted">{t("ends")}</span>
          <select
            value={endKind}
            onChange={(e) => setEndKind(e.target.value as ScheduleEnd["kind"])}
            className={field}
          >
            <option value="weeks">{t("endWeeks")}</option>
            <option value="sessions">{t("endSessions")}</option>
            <option value="until">{t("endUntil")}</option>
          </select>
        </label>
        {endKind === "weeks" && (
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("weeks")}</span>
            <input
              type="number"
              min={1}
              max={SCHEDULE_MAX_WEEKS}
              value={weeks}
              onChange={(e) =>
                setWeeks(Math.min(SCHEDULE_MAX_WEEKS, Math.max(1, Number(e.target.value) || 1)))
              }
              className={`${field} num w-24`}
            />
          </label>
        )}
        {endKind === "sessions" && (
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("sessions")}</span>
            <input
              type="number"
              min={1}
              max={SCHEDULE_MAX_SESSIONS}
              value={sessions}
              onChange={(e) =>
                setSessions(Math.min(SCHEDULE_MAX_SESSIONS, Math.max(1, Number(e.target.value) || 1)))
              }
              className={`${field} num w-24`}
            />
          </label>
        )}
        {endKind === "until" && (
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("until")}</span>
            <DateInput
              dir="ltr"
              min={firstDate}
              max={addDays(firstDate, SCHEDULE_MAX_WEEKS * 7 - 1)}
              value={until}
              onChange={(e) => e.target.value && setUntil(e.target.value)}
              className={`${field} num`}
            />
          </label>
        )}
      </div>
      <p className="text-[13px] text-muted">{t("capped")}</p>

      <section aria-live="polite" className="flex flex-col gap-2">
        <h3 className="text-[14px] font-medium">{t("preview")}</h3>
        {failed ? (
          <p role="alert" className="text-[14px] text-red-text">
            {t("previewError")}
          </p>
        ) : !visits ? (
          <p className="text-[14px] text-muted">{t("loading")}</p>
        ) : (
          <>
            <p className="text-[13px] text-muted">
              {t("count", { n: formatNumber(count, locale), total: formatNumber(visits.length, locale) })} ·{" "}
              {t("reviewCount", { n: formatNumber(visits.filter(needsReview).length, locale) })} ·{" "}
              {t("untickHint")}
            </p>
            {visits.some((v) => !needsReview(v)) && (
              <button
                type="button"
                className="self-start py-2 text-brand underline"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {t("validDates")}
              </button>
            )}
            <ul className="flex flex-col rounded-control border border-line empty:hidden">
              {visits
                .filter((v) => expanded || needsReview(v))
                .map((v) => {
                  const at = new Date(v.startsAt);
                  const key = dateKeyOf(at);
                  return (
                    <li key={v.startsAt} className="border-b border-line last:border-b-0">
                      <label className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={!skip.includes(key)}
                          onChange={(e) =>
                            setSkip((s) => (e.target.checked ? s.filter((k) => k !== key) : [...s, key]))
                          }
                          className="size-4"
                        />
                        <span className="num flex-1 whitespace-nowrap">
                          {formatDate(at, locale, { weekday: true })} · {formatTime(at, locale)}
                        </span>
                        {v.problem && (
                          <span className="rounded-chip bg-amber-bg px-2 py-0.5 text-[12px] text-amber-text">
                            {problemText(v)}
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
