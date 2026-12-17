import { getTranslations } from "next-intl/server";
import { Fragment } from "react";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber, formatTime, TIME_ZONE } from "@/lib/format";
import { addDays, dateKeyOf, daysInMonth, localToUtc, weekdayOf } from "@/lib/tz";
import { blocksOnDay, type BlockedInterval } from "@/features/calendar/blocks";
import { DayCard } from "./appointment-card";
import { DayPeek } from "./day-peek";
import type { AppointmentView } from "./service";

/** Saturday first (Jordan's clinic week). */
const WEEK_ORDER = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"] as const;

/**
 * The month at a glance: a seven-column grid, one cell per day with its appointment count and the first few
 * appointments. A click or tap opens a small window with that day's appointments and a link to the day itself (an
 * empty day is a plain link). Closed days (no working hours) are shaded.
 */
export async function CalendarMonth({
  monthStart,
  roomFilter,
  todayKey,
  appointments,
  closedDays,
  doctors,
  locale,
  blocks = [],
}: {
  /** `YYYY-MM-01` */
  monthStart: string;
  roomFilter?: string;
  todayKey: string;
  appointments: AppointmentView[];
  /** Weekday keys with no opening hours. */
  closedDays: Set<string>;
  /** member id → name, for the hover card. */
  doctors: Record<string, string>;
  locale: Locale;
  blocks?: BlockedInterval[];
}) {
  const t = await getTranslations("Calendar");
  const ta = await getTranslations("Appointments");

  const firstOffset = WEEK_ORDER.indexOf(weekdayOf(monthStart) as (typeof WEEK_ORDER)[number]);
  const weeks = Math.ceil((firstOffset + daysInMonth(monthStart)) / 7);
  const gridStart = addDays(monthStart, -firstOffset);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));

  const byDay = new Map<string, AppointmentView[]>();
  for (const a of appointments) {
    const key = dateKeyOf(a.startsAt);
    byDay.set(key, [...(byDay.get(key) ?? []), a]);
  }

  const weekdayName = (key: string, style: "short" | "narrow") =>
    new Intl.DateTimeFormat(locale, { weekday: style, timeZone: TIME_ZONE }).format(localToUtc(key, 12 * 60));
  const headerKeys = days.slice(0, 7);
  const month = monthStart.slice(0, 7);

  return (
    <div
      className="overflow-hidden rounded-card border border-line bg-surface"
      role="grid"
      aria-label={t("monthGrid")}
    >
      <div className="grid grid-cols-7 border-b border-line bg-surface-3" role="row">
        {headerKeys.map((key) => (
          <div
            key={key}
            role="columnheader"
            className="px-2 py-2.5 text-center text-[13px] font-medium text-muted sm:text-[14px]"
          >
            <span className="sm:hidden">{weekdayName(key, "narrow")}</span>
            <span className="hidden sm:inline">{weekdayName(key, "short")}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7" role="rowgroup">
        {days.map((key, i) => {
          const inMonth = key.startsWith(month);
          const isToday = key === todayKey;
          const list = byDay.get(key) ?? [];
          const closed = closedDays.has(weekdayOf(key));
          const dayBlocks = blocksOnDay(blocks, key);
          const clinicBlock = dayBlocks.find((b) => b.practitionerId === null);
          const day = Number(key.slice(8));
          const dateLabel = formatDate(localToUtc(key, 12 * 60), locale, { weekday: true, withYear: false });
          const cellLabel = `${formatNumber(day, locale)} · ${ta("count", { n: formatNumber(list.length, locale) })}`;
          const dayCard = <DayCard dateLabel={dateLabel} items={list} doctors={doctors} />;
          const cellClass = `group flex min-h-16 flex-col gap-1 border-line-soft p-1.5 hover:bg-surface-3 sm:min-h-32 sm:p-2 ${
            i % 7 !== 6 ? "border-e" : ""
          } ${i < days.length - 7 ? "border-b" : ""} ${!inMonth ? "bg-surface-3 text-faint" : clinicBlock ? "bg-amber-bg/60" : closed ? "bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--line-soft)_6px_7px)]" : ""}`;
          return (
            <Fragment key={key}>
              {list.length > 0 ? (
                <DayPeek
                  href={`/calendar?d=${key}${roomFilter ? "&room=" + roomFilter : ""}`}
                  label={dateLabel}
                  ariaLabel={cellLabel}
                  className={cellClass}
                  content={dayCard}
                >
                  <span className="flex items-center justify-between gap-1">
                    <span
                      className={`num inline-flex size-7 items-center justify-center rounded-full text-[14px] sm:text-[15px] ${
                        isToday ? "bg-brand font-semibold text-white" : inMonth ? "font-medium" : ""
                      }`}
                    >
                      {formatNumber(day, locale)}
                    </span>
                    {list.length > 0 && (
                      <span className="num hidden rounded-chip bg-surface-2 px-1.5 text-[13px] text-ink-2 sm:inline">
                        {formatNumber(list.length, locale)}
                      </span>
                    )}
                  </span>

                  {dayBlocks.length > 0 && (
                    <span className="hidden truncate text-[12px] font-medium text-amber-text sm:block">
                      {clinicBlock ? clinicBlock.reason : dayBlocks[0].reason}
                      {dayBlocks.length > 1 &&
                        !clinicBlock &&
                        ` +${formatNumber(dayBlocks.length - 1, locale)}`}
                    </span>
                  )}

                  {list.length > 0 && (
                    <span className="num text-sm font-medium sm:hidden">
                      {formatNumber(list.length, locale)}
                    </span>
                  )}
                  {/* Tablet and desktop: the first three appointments. */}
                  <ul className="hidden flex-col gap-0.5 sm:flex">
                    {list.slice(0, 3).map((a) => (
                      <li
                        key={a.id}
                        className={`flex items-baseline gap-1.5 truncate text-[13px] leading-snug ${
                          a.status === "no_show"
                            ? "text-red-text-2 line-through"
                            : a.status === "completed"
                              ? "text-muted"
                              : ""
                        }`}
                      >
                        <span className="num shrink-0 text-muted">{formatTime(a.startsAt, locale)}</span>
                        <span className="truncate">
                          {locale === "en" && a.patient.nameEn ? a.patient.nameEn : a.patient.nameAr}
                        </span>
                      </li>
                    ))}
                    {list.length > 3 && (
                      <li className="num text-[13px] text-muted">
                        {ta("more", { n: formatNumber(list.length - 3, locale) })}
                      </li>
                    )}
                  </ul>
                </DayPeek>
              ) : (
                <Link
                  href={`/calendar?d=${key}${roomFilter ? "&room=" + roomFilter : ""}`}
                  role="gridcell"
                  aria-label={cellLabel}
                  className={cellClass}
                >
                  <span className="flex items-center justify-between gap-1">
                    <span
                      className={`num inline-flex size-7 items-center justify-center rounded-full text-[14px] sm:text-[15px] ${
                        isToday ? "bg-brand font-semibold text-white" : inMonth ? "font-medium" : ""
                      }`}
                    >
                      {formatNumber(day, locale)}
                    </span>
                    {list.length > 0 && (
                      <span className="num hidden rounded-chip bg-surface-2 px-1.5 text-[13px] text-ink-2 sm:inline">
                        {formatNumber(list.length, locale)}
                      </span>
                    )}
                  </span>

                  {dayBlocks.length > 0 && (
                    <span className="hidden truncate text-[12px] font-medium text-amber-text sm:block">
                      {clinicBlock ? clinicBlock.reason : dayBlocks[0].reason}
                      {dayBlocks.length > 1 &&
                        !clinicBlock &&
                        ` +${formatNumber(dayBlocks.length - 1, locale)}`}
                    </span>
                  )}

                  {list.length > 0 && (
                    <span className="num text-sm font-medium sm:hidden">
                      {formatNumber(list.length, locale)}
                    </span>
                  )}
                  {/* Tablet and desktop: the first three appointments. */}
                  <ul className="hidden flex-col gap-0.5 sm:flex">
                    {list.slice(0, 3).map((a) => (
                      <li
                        key={a.id}
                        className={`flex items-baseline gap-1.5 truncate text-[13px] leading-snug ${
                          a.status === "no_show"
                            ? "text-red-text-2 line-through"
                            : a.status === "completed"
                              ? "text-muted"
                              : ""
                        }`}
                      >
                        <span className="num shrink-0 text-muted">{formatTime(a.startsAt, locale)}</span>
                        <span className="truncate">
                          {locale === "en" && a.patient.nameEn ? a.patient.nameEn : a.patient.nameAr}
                        </span>
                      </li>
                    ))}
                    {list.length > 3 && (
                      <li className="num text-[13px] text-muted">
                        {ta("more", { n: formatNumber(list.length - 3, locale) })}
                      </li>
                    )}
                  </ul>
                </Link>
              )}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
