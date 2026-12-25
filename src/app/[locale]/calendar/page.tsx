import { PeriodNav } from "@/components/ui/period-nav";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { z } from "zod";
import { blockedIntervals, listRooms } from "@/features/calendar/service";
import { CalendarDay } from "@/features/appointments/calendar-day";
import { CalendarMonth } from "@/features/appointments/calendar-month";
import { CalendarWeek } from "@/features/appointments/calendar-week";
import {
  getBookingOptions,
  getWorkingHours,
  listAppointments,
  type Actor,
} from "@/features/appointments/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { Link } from "@/i18n/navigation";
import { formatDate, formatMonth } from "@/lib/format";
import {
  addDays,
  addMonths,
  dateKeyOf,
  daysInMonth,
  dayBounds,
  isDateKey,
  localToUtc,
  weekdayOf,
} from "@/lib/tz";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Calendar");
  return { title: t("title") };
}

export default function CalendarPage({ searchParams }: PageProps<"/[locale]/calendar">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate
        active="calendar"
        allowed={(ctx) => can(ctx.member, "appointments.view_book", { ownedByMember: true })}
      >
        {async (ctx, locale) => {
          const t = await getTranslations("Calendar");
          const params = z
            .object({
              d: z.string().refine(isDateKey).optional().catch(undefined),
              view: z.enum(["day", "week", "month"]).catch("day"),
              room: z.uuid().optional().catch(undefined),
            })
            .parse(await searchParams);
          const todayKey = dateKeyOf(new Date());
          const dateKey = params.d ?? todayKey;
          const view = params.view;

          // Weeks start on Saturday (Jordan's clinic week).
          const WEEK_ORDER = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"];
          const weekStartKey = addDays(dateKey, -WEEK_ORDER.indexOf(weekdayOf(dateKey)));
          const monthStart = addMonths(dateKey, 0);
          const monthOffset = WEEK_ORDER.indexOf(weekdayOf(monthStart));
          const monthWeeks = Math.ceil((monthOffset + daysInMonth(monthStart)) / 7);
          const rangeStart =
            view === "month" ? addDays(monthStart, -monthOffset) : view === "week" ? weekStartKey : dateKey;
          const rangeEnd = addDays(rangeStart, view === "month" ? monthWeeks * 7 : view === "week" ? 7 : 1);

          const actor: Actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const { options, hours, rooms, blocks, ...loaded } = await withTenant(
            ctx.clinic.id,
            async (tx) => ({
              options: await getBookingOptions(tx, actor),
              hours: await getWorkingHours(tx, actor),
              rooms: await listRooms(tx, actor),
              blocks: await blockedIntervals(
                tx,
                actor,
                dayBounds(rangeStart).start,
                dayBounds(rangeEnd).start,
              ),
              appointments: await listAppointments(tx, actor, {
                from: dayBounds(rangeStart).start,
                to: dayBounds(rangeEnd).start,
              }),
            }),
          );
          const roomFilter = rooms.some((r) => r.id === params.room) ? params.room : undefined;
          const appointments = roomFilter
            ? loaded.appointments.filter((a) => a.roomId === roomFilter)
            : loaded.appointments;

          const canBook: Record<string, boolean> = {};
          const canManage: Record<string, boolean> = {};
          for (const p of options.practitioners) {
            const own = p.memberId === ctx.member.id;
            canBook[p.memberId] = can(ctx.member, "appointments.view_book", {
              mode: "write",
              ownedByMember: own,
            });
            canManage[p.memberId] = can(ctx.member, "appointments.move_cancel", {
              mode: "write",
              ownedByMember: own,
            });
          }

          const link = (d: string, v = view) =>
            `/calendar?d=${d}${v === "day" ? "" : `&view=${v}`}${roomFilter ? `&room=${roomFilter}` : ""}`;
          // Previous / next: a day, a week or a month depending on the view.
          const shifted = (dir: 1 | -1) =>
            view === "month" ? addMonths(dateKey, dir) : addDays(dateKey, dir * (view === "week" ? 7 : 1));
          const days = Array.from({ length: 7 }, (_, i) => {
            const key = addDays(weekStartKey, i);
            return { key, date: localToUtc(key, 12 * 60) };
          });
          const title =
            view === "month"
              ? formatMonth(localToUtc(monthStart, 12 * 60), locale)
              : view === "week"
                ? `${formatDate(days[0].date, locale, { withYear: false })} – ${formatDate(days[6].date, locale)}`
                : formatDate(localToUtc(dateKey, 12 * 60), locale, { weekday: true });

          const roomNav = (
            <nav aria-label={t("rooms")} className="mb-3 flex flex-wrap gap-2 text-[14px]">
              {[{ id: undefined, name: t("allRooms") }, ...rooms].map((r) => (
                <Link
                  key={r.id ?? "all"}
                  href={`/calendar?d=${dateKey}${view === "day" ? "" : "&view=" + view}${r.id ? `&room=${r.id}` : ""}`}
                  aria-current={r.id === roomFilter ? "page" : undefined}
                  className={`inline-flex min-h-11 max-w-full items-center rounded-chip border px-3 wrap-anywhere sm:min-h-8 ${r.id === roomFilter ? "border-brand bg-surface-2 font-medium" : "border-line text-muted hover:bg-surface-2"}`}
                >
                  {r.name}
                </Link>
              ))}
            </nav>
          );
          return (
            <Page>
              <PageHeader
                title={title}
                actions={
                  <>
                    <PeriodNav
                      navLabel={t("navLabel")}
                      prev={{ href: link(shifted(-1)), label: t("prev") }}
                      next={{ href: link(shifted(1)), label: t("next") }}
                      current={{ href: link(todayKey), label: t("today") }}
                    />
                    <div
                      role="group"
                      aria-label={t("viewLabel")}
                      className="flex rounded-control bg-surface-2 p-0.5 text-[14px]"
                    >
                      {(["day", "week", "month"] as const).map((v) => (
                        <Link
                          key={v}
                          href={link(dateKey, v)}
                          aria-current={v === view ? "page" : undefined}
                          className={`inline-flex min-h-10 items-center rounded-chip px-3 sm:min-h-8 ${v === view ? "bg-surface font-medium text-ink ring-1 ring-line-strong" : "text-muted"}`}
                        >
                          {t(v)}
                        </Link>
                      ))}
                    </div>
                  </>
                }
              />
              {(rooms.length > 1 ||
                roomFilter ||
                (rooms.length === 1 && loaded.appointments.some((a) => !a.roomId))) &&
                (rooms.length > 4 ? (
                  <details key={roomFilter ?? "all"} className="mb-3">
                    <summary className="cursor-pointer py-2 text-sm">
                      {t("rooms")} · {rooms.find((r) => r.id === roomFilter)?.name ?? t("allRooms")}
                    </summary>
                    {roomNav}
                  </details>
                ) : (
                  roomNav
                ))}
              {view === "day" ? (
                <CalendarDay
                  key={dateKey}
                  dateKey={dateKey}
                  isToday={dateKey === todayKey}
                  ranges={hours[weekdayOf(dateKey)] ?? []}
                  practitioners={options.practitioners}
                  appointments={appointments}
                  canBook={canBook}
                  canManage={canManage}
                  rooms={rooms}
                  blocks={blocks.map((b) => ({
                    practitionerId: b.practitionerId,
                    startsAt: b.start.toISOString(),
                    endsAt: b.end.toISOString(),
                    reason: b.reason,
                  }))}
                />
              ) : view === "month" ? (
                <CalendarMonth
                  roomFilter={roomFilter}
                  monthStart={monthStart}
                  todayKey={todayKey}
                  appointments={appointments}
                  closedDays={
                    new Set(
                      ["sat", "sun", "mon", "tue", "wed", "thu", "fri"].filter(
                        (d) => !(hours[d] ?? []).length,
                      ),
                    )
                  }
                  doctors={Object.fromEntries(options.practitioners.map((p) => [p.memberId, p.name]))}
                  locale={locale}
                  blocks={blocks}
                />
              ) : (
                <CalendarWeek
                  roomFilter={roomFilter}
                  days={days}
                  appointments={appointments}
                  practitioners={options.practitioners}
                  locale={locale}
                  todayKey={todayKey}
                  blocks={blocks}
                  canManage={canManage}
                  canBook={canBook}
                />
              )}
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
