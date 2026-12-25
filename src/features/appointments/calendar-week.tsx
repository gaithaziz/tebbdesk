import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatNumber, formatDate, formatTime } from "@/lib/format";
import { addDays, dateKeyOf, localToUtc } from "@/lib/tz";
import { blocksOnDay, type BlockedInterval } from "@/features/calendar/blocks";
import { OpenAppointment } from "./open-appointment";
import type { AppointmentView } from "./service";

/** Week as a simple list per day (the MVP week view). */
export async function CalendarWeek({
  days,
  appointments,
  practitioners,
  locale,
  roomFilter,
  todayKey,
  blocks = [],
  canManage,
  canBook,
}: {
  days: { key: string; date: Date }[];
  appointments: AppointmentView[];
  practitioners: { memberId: string; name: string }[];
  locale: Locale;
  roomFilter?: string;
  todayKey: string;
  blocks?: BlockedInterval[];
  /** By practitioner: may move or cancel, and may confirm. */
  canManage: Record<string, boolean>;
  canBook: Record<string, boolean>;
}) {
  const t = await getTranslations("Appointments");
  const tc = await getTranslations("Calendar");
  // In the current week, days already over start folded, so today is near the top. Any other week opens in full.
  const thisWeek = days.some((d) => d.key === todayKey);
  const doctor = (id: string) => practitioners.find((p) => p.memberId === id)?.name ?? "";
  return (
    <div className="mt-5 max-w-5xl divide-y divide-line border-b border-line">
      {days.map(({ key, date }) => {
        const rows = appointments.filter((a) => dateKeyOf(a.startsAt) === key);
        const dayBlocks = blocksOnDay(blocks, key);
        return (
          <section
            key={key}
            aria-label={formatDate(date, locale, { weekday: true })}
            className="grid gap-x-6 gap-y-2 py-4 lg:grid-cols-[9rem_1fr]"
          >
            <h2 className="text-[16px] font-semibold">
              <Link
                href={`/calendar?d=${key}${roomFilter ? "&room=" + roomFilter : ""}`}
                className={`hover:underline ${key === todayKey ? "text-brand" : ""}`}
              >
                <span className="num">{formatDate(date, locale, { weekday: true, withYear: false })}</span>
              </Link>
            </h2>
            <div className="flex flex-col gap-2">
              {dayBlocks.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {dayBlocks.map((b) => (
                    <li
                      key={`${b.blockId}-${b.start.getTime()}`}
                      className="num rounded-chip border border-amber-fill/60 bg-amber-bg px-2.5 py-0.5 text-[13px] text-amber-text"
                    >
                      {b.reason} · {b.practitionerId ? doctor(b.practitionerId) : tc("wholeClinic")} ·{" "}
                      {b.start <= localToUtc(key, 0) && b.end >= localToUtc(addDays(key, 1), 0)
                        ? tc("allDay")
                        : `${formatTime(b.start, locale)}–${formatTime(b.end, locale)}`}
                    </li>
                  ))}
                </ul>
              )}
              {rows.length === 0 ? (
                <p className="text-[14px] text-muted lg:py-1">{tc("dayEmpty")}</p>
              ) : (
                <details open={!thisWeek || key >= todayKey}>
                  <summary className="cursor-pointer py-2 text-[14px] text-muted lg:py-1">
                    {t("count", { n: formatNumber(rows.length, locale) })}
                  </summary>
                  <ul className="divide-y divide-line-soft">
                    {rows.map((a) => (
                      <li key={a.id}>
                        <OpenAppointment
                          id={a.id}
                          canManage={canManage[a.practitionerId] ?? false}
                          canConfirm={canBook[a.practitionerId] ?? false}
                          className="grid w-full items-center gap-x-4 gap-y-0.5 rounded-control px-2 py-2.5 text-start hover:bg-surface-2 grid-cols-[6.5rem_minmax(0,1fr)] xl:grid-cols-[7rem_minmax(0,1fr)_9rem_9rem_5.5rem]"
                        >
                          <span className="num text-[15px]">
                            {formatTime(a.startsAt, locale)}–{formatTime(a.endsAt, locale)}
                          </span>
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="break-words text-[16px] font-medium xl:truncate">
                              {locale === "en" && a.patient.nameEn ? a.patient.nameEn : a.patient.nameAr}
                            </span>
                            {a.patient.allergies.length > 0 && (
                              <span className="shrink-0 whitespace-nowrap rounded-chip bg-red-bg px-2 py-0.5 text-[13px] text-red-text">
                                {t("allergyShort")}
                              </span>
                            )}
                          </span>
                          <span className="col-span-2 flex flex-wrap items-baseline gap-x-3 text-[14px] text-muted xl:contents">
                            <span className="xl:truncate">
                              {locale === "en" && a.service.nameEn ? a.service.nameEn : a.service.nameAr}
                            </span>
                            <span className="xl:truncate">{doctor(a.practitionerId)}</span>
                            <span
                              className={`xl:text-end ${a.status === "no_show" ? "text-red-text-2" : ""}`}
                            >
                              {a.pendingApproval ? t("pendingApproval") : t(`status.${a.status}`)}
                            </span>
                          </span>
                        </OpenAppointment>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
