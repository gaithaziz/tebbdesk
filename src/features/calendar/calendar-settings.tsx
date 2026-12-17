"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { HoursEditor } from "@/features/settings/hours-editor";
import { WEEKDAYS, normalizeHours, type WorkingHours } from "@/features/settings/hours";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatTime } from "@/lib/format";
import { addDays, localToUtc, parseHm } from "@/lib/tz";
import {
  addBlockAction,
  addRoomAction,
  removeBlockAction,
  saveMemberHoursAction,
  setRoomActiveAction,
} from "./actions";

export type BlockDto = {
  id: string;
  practitionerId: string | null;
  kind: "once" | "weekly";
  reason: string;
  startsAt: string | null;
  endsAt: string | null;
  weekday: string | null;
  fromMin: number | null;
  toMin: number | null;
  activeFrom: string | null;
  activeUntil: string | null;
};
export type PractitionerDto = {
  memberId: string;
  name: string;
  hours: Record<string, [string, string][]> | null;
};

const field = "rounded-button border border-line-strong px-3 py-2 focus:border-brand";
const card = "rounded-card border border-line bg-surface p-5";
const h2 = "mb-3 text-[17px] font-semibold";
const hm = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Rooms, blocked time (holidays, courses, days off) and each practitioner's own hours. Owner only. */
export function CalendarSettings({
  rooms,
  blocks,
  practitioners,
  today,
}: {
  rooms: { id: string; name: string; active: boolean }[];
  blocks: BlockDto[];
  practitioners: PractitionerDto[];
  today: string;
}) {
  const t = useTranslations("Settings.calendar");
  const router = useRouter();
  return (
    <div className="flex flex-col gap-6">
      <BlocksCard
        blocks={blocks}
        practitioners={practitioners}
        today={today}
        refresh={() => router.refresh()}
      />
      <RoomsCard rooms={rooms} t={t} refresh={() => router.refresh()} />
      <PractitionerHours practitioners={practitioners} refresh={() => router.refresh()} />
    </div>
  );
}

type T = ReturnType<typeof useTranslations<"Settings.calendar">>;

function RoomsCard({
  rooms,
  t,
  refresh,
}: {
  rooms: { id: string; name: string; active: boolean }[];
  t: T;
  refresh: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <section className={card} aria-label={t("rooms")}>
      <h2 className={h2}>{t("rooms")}</h2>
      <p className="mb-3 text-[14px] text-muted">{t("roomsHint")}</p>
      <ul className="mb-3 divide-y divide-line-soft">
        {rooms.length === 0 && <li className="py-2 text-muted">{t("noRooms")}</li>}
        {rooms.map((r) => (
          <li key={r.id} className={`flex items-center gap-3 py-2.5 ${r.active ? "" : "text-faint"}`}>
            <span className="flex-1 font-medium">{r.name}</span>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  await setRoomActiveAction({ id: r.id, active: !r.active });
                  refresh();
                })
              }
              className="text-[14px] text-muted hover:underline"
            >
              {r.active ? t("stop") : t("resume")}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const res = await addRoomAction(name);
            if (res.ok) {
              setName("");
              setError(null);
              refresh();
            } else setError(t("errors.invalid"));
          });
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-[13px] text-muted">{t("roomName")}</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            required
            className={field}
          />
        </label>
        <button
          type="submit"
          disabled={pending || !name.trim()}
          className="rounded-button bg-brand px-4 py-2 font-medium text-white disabled:opacity-50"
        >
          {t("addRoom")}
        </button>
        {error && (
          <span role="alert" className="text-[14px] text-red-text-2">
            {error}
          </span>
        )}
      </form>
    </section>
  );
}

function describe(b: BlockDto, locale: Locale, t: T): string {
  if (b.kind === "weekly" && b.weekday && b.fromMin !== null && b.toMin !== null) {
    const range = b.activeFrom || b.activeUntil ? ` (${b.activeFrom ?? "…"} → ${b.activeUntil ?? "…"})` : "";
    return `${t(`days.${b.weekday}` as "days.sat")} · ${hm(b.fromMin)}–${hm(b.toMin)}${range}`;
  }
  if (b.startsAt && b.endsAt) {
    const s = new Date(b.startsAt);
    const e = new Date(b.endsAt);
    return `${formatDate(s, locale)} ${formatTime(s, locale)} → ${formatDate(e, locale)} ${formatTime(e, locale)}`;
  }
  return "";
}

function BlocksCard({
  blocks,
  practitioners,
  today,
  refresh,
}: {
  blocks: BlockDto[];
  practitioners: PractitionerDto[];
  today: string;
  refresh: () => void;
}) {
  const t = useTranslations("Settings.calendar");
  const locale = useLocale() as Locale;
  const [scope, setScope] = useState("");
  const [kind, setKind] = useState<"once" | "weekly">("once");
  const [reason, setReason] = useState("");
  const [allDay, setAllDay] = useState(true);
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [timeFrom, setTimeFrom] = useState("09:00");
  const [timeTo, setTimeTo] = useState("13:00");
  const [weekday, setWeekday] = useState<string>("fri");
  const [activeFrom, setActiveFrom] = useState("");
  const [activeUntil, setActiveUntil] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const who = (id: string | null) =>
    id ? (practitioners.find((p) => p.memberId === id)?.name ?? "") : t("wholeClinic");

  function submit() {
    setError(null);
    const practitionerId = scope || null;
    const body =
      kind === "once"
        ? {
            kind: "once" as const,
            practitionerId,
            reason,
            startsAt: localToUtc(dateFrom, allDay ? 0 : parseHm(timeFrom)).toISOString(),
            endsAt: (allDay
              ? localToUtc(addDays(dateTo, 1), 0)
              : localToUtc(dateTo, parseHm(timeTo))
            ).toISOString(),
          }
        : {
            kind: "weekly" as const,
            practitionerId,
            reason,
            weekday,
            fromMin: parseHm(timeFrom),
            toMin: timeTo === "24:00" ? 1440 : parseHm(timeTo),
            activeFrom: activeFrom || null,
            activeUntil: activeUntil || null,
          };
    start(async () => {
      const res = await addBlockAction(body);
      if (res.ok) {
        setReason("");
        refresh();
      } else setError(t("errors.invalid"));
    });
  }

  return (
    <section className={card} aria-label={t("blocks")}>
      <h2 className={h2}>{t("blocks")}</h2>
      <p className="mb-3 text-[14px] text-muted">{t("blocksHint")}</p>
      <ul className="mb-4 divide-y divide-line-soft">
        {blocks.length === 0 && <li className="py-2 text-muted">{t("noBlocks")}</li>}
        {blocks.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{b.reason}</span>
              <span className="num block text-[14px] text-muted">
                {who(b.practitionerId)} · {b.kind === "weekly" ? t("weekly") : t("once")} ·{" "}
                {describe(b, locale, t)}
              </span>
            </span>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  await removeBlockAction(b.id);
                  refresh();
                })
              }
              className="text-[14px] text-red-text-2 hover:underline"
            >
              {t("remove")}
            </button>
          </li>
        ))}
      </ul>
      <details>
        <summary className="cursor-pointer py-3 font-medium text-brand">{t("addBlock")}</summary>{" "}
        <form
          className="mt-4 grid gap-3 border-t border-line-soft pt-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("reason")}</span>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={120}
              required
              placeholder={t("reasonExample")}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("who")}</span>
            <select value={scope} onChange={(e) => setScope(e.target.value)} className={field}>
              <option value="">{t("wholeClinic")}</option>
              {practitioners.map((p) => (
                <option key={p.memberId} value={p.memberId}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div role="group" aria-label={t("kind")} className="flex gap-4 sm:col-span-2">
            {(["once", "weekly"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="block-kind"
                  checked={kind === k}
                  onChange={() => setKind(k)}
                  className="size-4"
                />
                {t(k)}
              </label>
            ))}
          </div>
          {kind === "once" ? (
            <>
              <label className="flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={allDay}
                  onChange={(e) => setAllDay(e.target.checked)}
                  className="size-4"
                />
                {t("allDay")}
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">{t("dateFrom")}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    if (e.target.value > dateTo) setDateTo(e.target.value);
                  }}
                  required
                  className={`${field} num text-start`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">{t("dateTo")}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={dateTo}
                  min={dateFrom}
                  onChange={(e) => setDateTo(e.target.value)}
                  required
                  className={`${field} num text-start`}
                />
              </label>
              {!allDay && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("timeFrom")}</span>
                    <input
                      type="time"
                      dir="ltr"
                      value={timeFrom}
                      onChange={(e) => setTimeFrom(e.target.value)}
                      required
                      className={`${field} num text-start`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("timeTo")}</span>
                    <input
                      type="time"
                      dir="ltr"
                      value={timeTo}
                      onChange={(e) => setTimeTo(e.target.value)}
                      required
                      className={`${field} num text-start`}
                    />
                  </label>
                </>
              )}
            </>
          ) : (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">{t("weekday")}</span>
                <select value={weekday} onChange={(e) => setWeekday(e.target.value)} className={field}>
                  {WEEKDAYS.map((d) => (
                    <option key={d} value={d}>
                      {t(`days.${d}`)}
                    </option>
                  ))}
                </select>
              </label>
              <span />
              <label className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">{t("timeFrom")}</span>
                <input
                  type="time"
                  dir="ltr"
                  value={timeFrom}
                  onChange={(e) => setTimeFrom(e.target.value)}
                  required
                  className={`${field} num text-start`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">{t("timeTo")}</span>
                <input
                  type="time"
                  dir="ltr"
                  value={timeTo}
                  onChange={(e) => setTimeTo(e.target.value)}
                  required
                  className={`${field} num text-start`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">{t("activeFrom")}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={activeFrom}
                  onChange={(e) => setActiveFrom(e.target.value)}
                  className={`${field} num text-start`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">{t("activeUntil")}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={activeUntil}
                  onChange={(e) => setActiveUntil(e.target.value)}
                  className={`${field} num text-start`}
                />
              </label>
            </>
          )}
          {error && (
            <p role="alert" className="text-[14px] text-red-text-2 sm:col-span-2">
              {error}
            </p>
          )}
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={pending || !reason.trim()}
              className="rounded-button bg-brand px-5 py-2 font-medium text-white disabled:opacity-50"
            >
              {t("addBlock")}
            </button>
          </div>
        </form>
      </details>
    </section>
  );
}

function PractitionerHours({
  practitioners,
  refresh,
}: {
  practitioners: PractitionerDto[];
  refresh: () => void;
}) {
  const t = useTranslations("Settings.calendar");
  const [open, setOpen] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (practitioners.length === 0) return null;
  return (
    <section className={card} aria-label={t("hours")}>
      <h2 className={h2}>{t("hours")}</h2>
      <p className="mb-3 text-[14px] text-muted">{t("hoursHint")}</p>
      <ul className="divide-y divide-line-soft">
        {practitioners.map((p) => (
          <li key={p.memberId} className="py-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex-1 font-medium">{p.name}</span>
              <span className="text-[14px] text-muted">{p.hours ? t("ownHours") : t("followsClinic")}</span>
              <button
                type="button"
                onClick={() => setOpen(open === p.memberId ? null : p.memberId)}
                className="text-[14px] font-medium text-brand hover:underline"
              >
                {open === p.memberId ? t("close") : t("edit")}
              </button>
              {p.hours && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      await saveMemberHoursAction({ memberId: p.memberId, hours: null });
                      setOpen(null);
                      refresh();
                    })
                  }
                  className="text-[14px] text-muted hover:underline"
                >
                  {t("useClinicHours")}
                </button>
              )}
            </div>
            {open === p.memberId && (
              <div className="mt-3">
                <HoursEditor
                  initial={normalizeHours(p.hours ?? {})}
                  save={async (hours: WorkingHours) => {
                    const res = await saveMemberHoursAction({ memberId: p.memberId, hours });
                    return res.ok ? { ok: true } : { ok: false, error: "unknown" };
                  }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
