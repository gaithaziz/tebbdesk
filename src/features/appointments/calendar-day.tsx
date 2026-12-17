"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@/i18n/routing";
import { formatNumber, formatTime } from "@/lib/format";
import { dateKeyOf, dayBounds, minutesOfDay, parseHm } from "@/lib/tz";
import { HoverCard } from "@/components/ui/hover-card";

import { AppointmentCard } from "./appointment-card";
import { AppointmentDetails } from "./appointment-dialog";
import { OPEN_EVENT } from "./new-appointment";
import type { AppointmentView } from "./service";
import { canMove, isUnconfirmed } from "./state";

/** 1.8px per minute = 108px per hour: a 15-minute step is 27px and a 20-minute visit fits a clear one-line block. */
const PX_PER_MIN = 2;
const SNAP_MIN = 15;

type Props = {
  dateKey: string;
  isToday: boolean;
  /** Local open ranges for this weekday, e.g. [["09:00","13:00"]]. */
  ranges: [string, string][];
  practitioners: { memberId: string; name: string }[];
  appointments: AppointmentView[];
  /** Per practitioner: may the signed-in member book / move / cancel there (decided on the server). */
  canBook: Record<string, boolean>;
  canManage: Record<string, boolean>;
  /** Blocked time touching this day (holidays, courses, days off); practitionerId null = the whole clinic. */
  blocks?: { practitionerId: string | null; startsAt: string; endsAt: string; reason: string }[];
  rooms?: { id: string; name: string }[];
};

function blockClass(a: AppointmentView, unconfirmed: boolean): string {
  switch (a.status) {
    case "completed":
      return "bg-done text-ink-2 border border-transparent";
    case "in_session":
      return "bg-brand text-white border border-transparent";
    case "arrived":
      return "bg-surface border-2 border-brand text-ink";
    case "no_show":
      return "bg-red-bg text-red-text border border-red-fill line-through";
    default:
      return unconfirmed
        ? "bg-amber-bg text-amber-text border border-dashed border-amber-fill"
        : "bg-surface text-ink border border-line-strong";
  }
}

/** One day: a column per practitioner on an hour grid (docs/DESIGN.md › CalendarDay). */
export function CalendarDay({
  dateKey,
  isToday,
  ranges,
  practitioners,
  appointments,
  canBook,
  canManage,
  blocks = [],
  rooms = [],
}: Props) {
  const t = useTranslations("Appointments");
  const locale = useLocale() as Locale;
  const [now, setNow] = useState<Date | null>(null);
  const [selected, setSelected] = useState<AppointmentView | null>(null);
  // Dragging an appointment to another time or practitioner (mouse only; the Move dialog is the keyboard way).
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const dragged = useRef(false);
  const [proposal, setProposal] = useState<{ startsAt: Date; practitionerId: string }>();
  // The now-line moves every minute. Starts null so server and client markup match on first render.
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const handle = setInterval(tick, 60_000);
    return () => clearInterval(handle);
  }, []);

  const opens = ranges.map(([s]) => parseHm(s));
  const closes = ranges.map(([, e]) => parseHm(e));
  const dayStart = dayBounds(dateKey).start;
  const minuteOf = (d: Date) => Math.round((d.getTime() - dayStart.getTime()) / 60_000);
  const apptMinutes = appointments.flatMap((a) => [minuteOf(a.startsAt), minuteOf(a.endsAt)]);
  const first = Math.min(...opens, ...apptMinutes, 8 * 60);
  const last = Math.max(...closes, ...apptMinutes, 18 * 60);
  const startMin = Math.floor(first / 60) * 60;
  const endMin = Math.min(24 * 60, Math.ceil(last / 60) * 60);
  const height = (endMin - startMin) * PX_PER_MIN;
  const hours = Array.from({ length: (endMin - startMin) / 60 + 1 }, (_, i) => startMin / 60 + i);

  // Closed stretches inside the visible range (hatched).
  const closed: [number, number][] = [];
  let cursor = startMin;
  for (const [o, c] of [...ranges]
    .map(([s, e]) => [parseHm(s), parseHm(e)] as const)
    .sort((a, b) => a[0] - b[0])) {
    if (o > cursor) closed.push([cursor, o]);
    cursor = Math.max(cursor, c);
  }
  if (cursor < endMin) closed.push([cursor, endMin]);
  if (ranges.length === 0) closed.splice(0, closed.length, [startMin, endMin]);

  const nowMin = now && isToday ? minutesOfDay(now) : null;
  const solo = practitioners.length === 1;

  function bookAt(practitionerId: string, clientY: number, top: number) {
    const raw = startMin + (clientY - top) / PX_PER_MIN;
    const snapped = Math.floor(raw / SNAP_MIN) * SNAP_MIN;
    const startsAt = new Date(dayStart.getTime() + snapped * 60_000).toISOString();
    window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { practitionerId, startsAt } }));
  }

  /** Drops an appointment at screen point (x, y): the column under it and the snapped time. */
  function dropAt(a: AppointmentView, x: number, y: number, grab: number) {
    const col = document.elementsFromPoint(x, y).find((el) => (el as HTMLElement).dataset.col) as
      HTMLElement | undefined;
    if (!col) return;
    const practitionerId = col.dataset.col!;
    if (!canManage[practitionerId]) return;
    const raw = startMin + (y - grab - col.getBoundingClientRect().top) / PX_PER_MIN;
    const snapped = Math.round(raw / SNAP_MIN) * SNAP_MIN;
    const startsAt = new Date(dayStart.getTime() + snapped * 60_000);
    if (startsAt.getTime() === a.startsAt.getTime() && practitionerId === a.practitionerId) return;
    setProposal({ startsAt, practitionerId });
    setSelected(a);
  }

  /** Mouse: drag after 6px. Touch: press and hold, then drag (a quick swipe still scrolls the page). */
  function startDrag(e: React.PointerEvent, a: AppointmentView) {
    if (a.pendingApproval || !canManage[a.practitionerId] || !canMove(a.status)) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const target = e.currentTarget as HTMLElement;
    const grab = e.clientY - target.getBoundingClientRect().top;

    if (e.pointerType === "touch") {
      let active = false;
      let cancelled = false;
      const onTouchMove = (ev: TouchEvent) => {
        const t = ev.touches[0];
        if (!active) {
          // Moved before the hold finished: the person is scrolling.
          if (Math.hypot(t.clientX - startX, t.clientY - startY) > 8) cancel();
          return;
        }
        ev.preventDefault();
        setDrag({ id: a.id, dx: t.clientX - startX, dy: t.clientY - startY });
      };
      const cleanup = () => {
        window.clearTimeout(timer);
        window.removeEventListener("touchmove", onTouchMove);
        window.removeEventListener("touchend", onTouchEnd);
        window.removeEventListener("touchcancel", cancel);
      };
      function cancel() {
        cancelled = true;
        cleanup();
        setDrag(null);
      }
      const onTouchEnd = (ev: TouchEvent) => {
        cleanup();
        setDrag(null);
        if (!active || cancelled) return;
        dragged.current = true;
        setTimeout(() => (dragged.current = false), 0);
        const t = ev.changedTouches[0];
        dropAt(a, t.clientX, t.clientY, grab);
      };
      const timer = window.setTimeout(() => {
        active = true;
        navigator.vibrate?.(15);
        setDrag({ id: a.id, dx: 0, dy: 0 });
      }, 450);
      window.addEventListener("touchmove", onTouchMove, { passive: false });
      window.addEventListener("touchend", onTouchEnd);
      window.addEventListener("touchcancel", cancel);
      return;
    }

    if (e.pointerType !== "mouse" || e.button !== 0) return;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      moved = true;
      dragged.current = true;
      setDrag({ id: a.id, dx: ev.clientX - startX, dy: ev.clientY - startY });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDrag(null);
      if (!moved) return;
      setTimeout(() => (dragged.current = false), 0);
      dropAt(a, ev.clientX, ev.clientY, grab);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  /** Keyboard: Alt + ↑/↓ moves 15 minutes, Alt + ←/→ moves to the neighbouring practitioner's column. */
  function keyMove(e: React.KeyboardEvent, a: AppointmentView) {
    if (!e.altKey || a.pendingApproval || !canManage[a.practitionerId] || !canMove(a.status)) return;
    let startsAt = a.startsAt;
    let practitionerId = a.practitionerId;
    if (e.key === "ArrowUp") startsAt = new Date(a.startsAt.getTime() - SNAP_MIN * 60_000);
    else if (e.key === "ArrowDown") startsAt = new Date(a.startsAt.getTime() + SNAP_MIN * 60_000);
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      // Columns run right to left in Arabic, so "right" is the previous column there.
      const forward = (e.key === "ArrowRight") === (locale !== "ar");
      const i = practitioners.findIndex((p) => p.memberId === a.practitionerId);
      const next = practitioners[i + (forward ? 1 : -1)];
      if (!next || !canManage[next.memberId]) return;
      practitionerId = next.memberId;
    } else return;
    e.preventDefault();
    setProposal({ startsAt, practitionerId });
    setSelected(a);
  }

  if (practitioners.length === 0) {
    return <p className="mt-10 text-center text-muted">{t("noPractitioners")}</p>;
  }

  const sorted = [...appointments].sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
  const doctorName = (id: string) => practitioners.find((p) => p.memberId === id)?.name ?? "";

  const finished = (a: AppointmentView) =>
    !!now && a.endsAt < now && ["completed", "cancelled", "no_show"].includes(a.status);
  const earlier = sorted.filter(finished);
  const active = sorted.filter((a) => !finished(a));
  const phoneRow = (a: AppointmentView) => {
    const label = locale === "en" && a.patient.nameEn ? a.patient.nameEn : a.patient.nameAr;
    const unconfirmed = now ? isUnconfirmed(a.status, a.startsAt, now) : false;
    return (
      <li key={a.id}>
        <button
          type="button"
          onClick={() => setSelected(a)}
          className="grid w-full grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-3 px-4 py-3 text-start"
        >
          <span className="num text-[16px] font-medium">{formatTime(a.startsAt, locale)}</span>
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="min-w-0 truncate text-[16px] font-medium">{label}</span>
              {a.patient.allergies.length > 0 && (
                <span className="shrink-0 whitespace-nowrap rounded-chip bg-red-bg px-2 py-0.5 text-[13px] text-red-text">
                  {t("allergyShort")}
                </span>
              )}
            </span>
            <span className="block truncate text-[14px] text-muted">
              {locale === "en" && a.service.nameEn ? a.service.nameEn : a.service.nameAr}
              {!solo && <> · {doctorName(a.practitionerId)}</>} ·{" "}
              <span
                className={unconfirmed ? "text-amber-text" : a.status === "no_show" ? "text-red-text-2" : ""}
              >
                {a.pendingApproval
                  ? t("pendingApproval")
                  : unconfirmed
                    ? t("unconfirmed")
                    : t(`status.${a.status}`)}
              </span>
            </span>
          </span>
        </button>
      </li>
    );
  };
  return (
    <>
      {/* Phones: "my day" as one list (docs/DESIGN.md › Layout). The grid below is for tablets and up. */}
      {now && dateKey >= dateKeyOf(now) && ranges.length > 0 && Object.values(canBook).some(Boolean) && (
        <button
          type="button"
          className="min-h-11 font-medium text-brand sm:hidden"
          onClick={() => window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { slotDay: dateKey } }))}
        >
          {t("findDaySlot")}
        </button>
      )}
      <ul className="mt-2 divide-y divide-line-soft rounded-card border border-line bg-surface sm:hidden">
        {sorted.length === 0 && <li className="px-4 py-6 text-[14px] text-muted">{t("dayEmpty")}</li>}
        {active.map(phoneRow)}
        {earlier.length > 0 && (
          <li>
            <details>
              <summary className="cursor-pointer p-4">
                {t("finishedCount", { n: formatNumber(earlier.length, locale) })}
              </summary>
              <ul className="divide-y divide-line-soft">{earlier.map(phoneRow)}</ul>
            </details>
          </li>
        )}
      </ul>
      {ranges.length === 0 && (
        <p className="mt-5 rounded-card border border-line bg-surface-2 px-4 py-3 text-[15px] text-muted">
          {t("closedDay")}
        </p>
      )}
      <div className="mt-5 hidden overflow-x-auto rounded-card border border-line bg-surface sm:block">
        <div className="flex min-w-fit">
          <div className="sticky start-0 z-10 w-14 shrink-0 border-e border-line-soft bg-surface">
            <div className="h-12 border-b border-line" />
            <div className="relative" style={{ height }}>
              {hours.slice(0, -1).map((h) => (
                <span
                  key={h}
                  className="num absolute end-2 -translate-y-1/2 text-[13px] text-muted"
                  style={{ top: (h * 60 - startMin) * PX_PER_MIN + (h * 60 === startMin ? 8 : 0) }}
                >
                  {formatNumber(h % 12 || 12, locale)}
                </span>
              ))}
            </div>
          </div>

          <div
            className="relative flex flex-1"
            style={{ minWidth: practitioners.length * (solo ? 280 : 180) }}
          >
            {practitioners.map((p) => (
              <div key={p.memberId} className="min-w-0 flex-1 border-e border-line-soft last:border-e-0">
                <div className="flex h-12 items-center border-b border-line px-3 text-[15px] font-medium">
                  {p.name}
                </div>
                <div
                  data-col={p.memberId}
                  className={`relative ${canBook[p.memberId] ? "cursor-cell" : ""}`}
                  style={{ height }}
                  onClick={(e) => {
                    if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.bg) return;
                    if (!canBook[p.memberId]) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    bookAt(p.memberId, e.clientY, rect.top);
                  }}
                >
                  {hours.slice(0, -1).map((h) => (
                    <div
                      key={h}
                      data-bg="1"
                      className="absolute inset-x-0 border-t border-line-soft"
                      style={{ top: (h * 60 - startMin) * PX_PER_MIN }}
                    />
                  ))}
                  {hours.slice(0, -1).map((h) => (
                    <div
                      key={`half-${h}`}
                      data-bg="1"
                      className="absolute inset-x-0 border-t border-dashed border-line-soft opacity-60"
                      style={{ top: (h * 60 + 30 - startMin) * PX_PER_MIN }}
                    />
                  ))}
                  {closed.map(([a, b]) => (
                    <div
                      key={`${a}-${b}`}
                      data-bg="1"
                      aria-hidden
                      className="absolute inset-x-0 bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--line-soft)_6px_7px)] bg-surface-3"
                      style={{ top: (a - startMin) * PX_PER_MIN, height: (b - a) * PX_PER_MIN }}
                    />
                  ))}
                  {blocks
                    .filter((b) => b.practitionerId === null || b.practitionerId === p.memberId)
                    .map((b) => {
                      const from = Math.max(startMin, minuteOf(new Date(b.startsAt)));
                      const to = Math.min(endMin, minuteOf(new Date(b.endsAt)));
                      if (to <= from) return null;
                      return (
                        <div
                          key={`${b.startsAt}-${b.endsAt}-${b.reason}-${b.practitionerId}`}
                          data-bg="1"
                          className="absolute inset-x-0 border-y border-amber-fill/50 bg-[repeating-linear-gradient(45deg,transparent_0_6px,var(--amber-fill)_6px_7px)] bg-amber-bg/60"
                          style={{ top: (from - startMin) * PX_PER_MIN, height: (to - from) * PX_PER_MIN }}
                        >
                          <span className="pointer-events-none block truncate px-2 py-0.5 text-[12px] font-medium text-amber-text">
                            {b.reason}
                          </span>
                        </div>
                      );
                    })}
                  {appointments
                    .filter((a) => a.practitionerId === p.memberId)
                    .map((a) => {
                      const top = (minuteOf(a.startsAt) - startMin) * PX_PER_MIN;
                      const h = Math.max(32, (minuteOf(a.endsAt) - minuteOf(a.startsAt)) * PX_PER_MIN - 2);
                      const unconfirmed = now ? isUnconfirmed(a.status, a.startsAt, now) : false;
                      const label = locale === "en" && a.patient.nameEn ? a.patient.nameEn : a.patient.nameAr;
                      return (
                        <HoverCard
                          key={a.id}
                          content={<AppointmentCard appt={a} doctorName={doctorName(a.practitionerId)} />}
                        >
                          <button
                            data-compact
                            type="button"
                            onClick={() => {
                              if (!dragged.current) setSelected(a);
                            }}
                            onPointerDown={(e) => startDrag(e, a)}
                            onKeyDown={(e) => keyMove(e, a)}
                            aria-keyshortcuts={
                              canManage[a.practitionerId] && canMove(a.status)
                                ? "Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
                                : undefined
                            }
                            aria-label={`${label} ${formatTime(a.startsAt, locale)} ${a.pendingApproval ? t("pendingApproval") : t(`status.${a.status}`)}`}
                            className={`absolute inset-x-1 select-none [-webkit-touch-callout:none] overflow-hidden rounded-control px-2 py-1 text-start text-[14px] leading-tight ${blockClass(a, unconfirmed)} ${drag?.id === a.id ? "z-20 cursor-grabbing opacity-80 shadow-lg" : ""}`}
                            style={{
                              top,
                              height: h,
                              transform:
                                drag?.id === a.id ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined,
                            }}
                          >
                            {(() => {
                              const svcName =
                                locale === "en" && a.service.nameEn ? a.service.nameEn : a.service.nameAr;
                              const allergy = a.patient.allergies.length > 0 && (
                                <span className="shrink-0 text-[12px] font-medium text-red-text-2">
                                  ● {t("allergyShort")}
                                </span>
                              );
                              const time = (
                                <span className="num text-[12px] opacity-80">
                                  {formatTime(a.startsAt, locale)}
                                </span>
                              );
                              // Short visits: one line. Medium: name, then time and service. Tall: three lines.
                              if (h < 40)
                                return (
                                  <span className="flex items-baseline gap-1.5">
                                    {time}
                                    <span className="truncate font-medium">{label}</span>
                                    {allergy}
                                  </span>
                                );
                              return (
                                <>
                                  <span className="flex items-baseline gap-1.5">
                                    <span className="truncate font-medium">{label}</span>
                                    {allergy}
                                  </span>
                                  <span className="flex items-baseline gap-1.5 text-[13px] opacity-80">
                                    {time}
                                    <span className="truncate">· {svcName}</span>
                                  </span>
                                </>
                              );
                            })()}
                          </button>
                        </HoverCard>
                      );
                    })}
                </div>
              </div>
            ))}
            {nowMin !== null && nowMin >= startMin && nowMin <= endMin && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-ink"
                style={{ top: 48 + (nowMin - startMin) * PX_PER_MIN }}
              >
                <span className="num absolute start-0 -translate-y-1/2 rounded-chip bg-solid px-1.5 py-0.5 text-[12px] text-white">
                  {formatTime(now!, locale)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
      {selected && (
        <AppointmentDetails
          proposal={proposal}
          appt={selected}
          rooms={rooms}
          practitioners={practitioners}
          canManage={canManage[selected.practitionerId] ?? false}
          canConfirm={canBook[selected.practitionerId] ?? false}
          onClose={() => {
            setSelected(null);
            setProposal(undefined);
          }}
        />
      )}
    </>
  );
}
