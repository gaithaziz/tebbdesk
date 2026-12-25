"use client";

import { DateInput } from "@/components/ui/date-input";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber, formatTime } from "@/lib/format";
import { currentScreen, patientHref } from "@/lib/return-to";
import { dateKeyOf, localToUtc, minutesOfDay, parseHm } from "@/lib/tz";
import {
  cancelAppointmentAction,
  leaveWithoutVisitAction,
  undoFlowAction,
  cancelSeriesAction,
  confirmAppointmentAction,
  markNoShowAction,
  moveAppointmentAction,
} from "./actions";
import { canMove } from "./state";
import type { AppointmentView } from "./service";

const field = "rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand";

/** What the staff can do with one appointment: see it, move it, cancel it, mark it a no-show. */
export function AppointmentDetails({
  proposal,
  appt,
  rooms = [],
  practitioners,
  canManage,
  canConfirm,
  onClose,
}: {
  proposal?: { startsAt: Date; practitionerId: string };
  appt: AppointmentView;
  rooms?: { id: string; name: string }[];
  practitioners: { memberId: string; name: string }[];
  /** The server's verdict for this appointment's practitioner (own-scope roles can only manage their own). */
  canManage: boolean;
  /** May confirm by hand (booking permission for this practitioner). */
  canConfirm: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("Appointments");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [mode, setMode] = useState<"view" | "move" | "cancel" | "leave">(proposal ? "move" : "view");
  const [date, setDate] = useState(dateKeyOf(proposal?.startsAt ?? appt.startsAt));
  const initial = minutesOfDay(proposal?.startsAt ?? appt.startsAt);
  const [time, setTime] = useState(
    `${String(Math.floor(initial / 60)).padStart(2, "0")}:${String(initial % 60).padStart(2, "0")}`,
  );
  const [doc, setDoc] = useState(proposal?.practitionerId ?? appt.practitionerId);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  const [openedAt] = useState(() => Date.now());
  // This window only ever opens in the browser, so the way back can be read once here.
  const [here] = useState(() => (typeof window === "undefined" ? null : currentScreen()));
  useEffect(() => root.current?.focus({ preventScroll: true }), []);

  const name = locale === "en" && appt.patient.nameEn ? appt.patient.nameEn : appt.patient.nameAr;
  const doctor = practitioners.find((p) => p.memberId === appt.practitionerId)?.name ?? "";
  const movable = !appt.pendingApproval && canManage && canMove(appt.status);
  const noShowAllowed =
    !appt.pendingApproval &&
    canManage &&
    (appt.status === "booked" || appt.status === "confirmed") &&
    appt.startsAt.getTime() <= openedAt;

  // One step back, the same day only (the server checks the day, the bill and the slot again).
  const undoable =
    dateKeyOf(appt.startsAt) === dateKeyOf(new Date(openedAt)) &&
    (appt.status === "arrived" ||
      appt.status === "in_session" ||
      appt.status === "completed" ||
      appt.status === "no_show")
      ? appt.status
      : null;

  // Blocked time or a busy room: say so, and let staff move anyway.
  const [warning, setWarning] = useState<string | null>(null);

  function finish(res: { ok: boolean; error?: string; reason?: string }) {
    if (res.ok) {
      onClose();
      router.refresh();
    } else if (res.error === "blocked" || res.error === "room_busy") {
      setError(null);
      setWarning(
        res.error === "blocked"
          ? t("new.blockedWarning", { reason: res.reason ?? "" })
          : t("new.roomBusyWarning"),
      );
    } else {
      setWarning(null);
      setError(t(`errors.${res.error ?? "unknown"}`));
    }
  }

  const room = rooms.find((r) => r.id === appt.roomId)?.name;
  const moveNow = (override: boolean) =>
    startTransition(async () =>
      finish(
        await moveAppointmentAction({
          id: appt.id,
          startsAt: localToUtc(date, parseHm(time)).toISOString(),
          practitionerId: doc,
          overrideBlock: override,
          overrideRoom: override,
        }),
      ),
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={root}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="appt-title"
        className="max-h-[90dvh] overflow-y-auto w-full max-w-sm rounded-dialog border border-line bg-surface outline-none shadow-[0_24px_60px_rgba(0,0,0,.18)]"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="flex-1">
            <h2 id="appt-title" className="text-[18px] font-semibold leading-tight">
              {name}
            </h2>
            <p className="num mt-1 text-[14px] text-muted">
              {formatDate(appt.startsAt, locale, { weekday: true })} · {formatTime(appt.startsAt, locale)}–
              {formatTime(appt.endsAt, locale)}
            </p>
            <p className="text-[14px] text-muted">
              {locale === "en" && appt.service.nameEn ? appt.service.nameEn : appt.service.nameAr} · {doctor}
              {room && <> · {room}</>}
            </p>
          </div>
          <button
            type="button"
            autoFocus
            aria-label={t("close")}
            onClick={onClose}
            className="rounded-control px-2 py-1 text-muted hover:bg-surface-2"
          >
            ×
          </button>
        </div>
        {appt.patient.allergies.length > 0 && (
          <p className="border-b border-line bg-red-bg px-5 py-2 text-[14px] font-medium text-red-text">
            {t("allergy", { list: appt.patient.allergies.join("، ") })}
          </p>
        )}
        <div className="flex flex-col gap-3 px-5 py-4 text-[15px]">
          <p>
            <span className="text-muted">{t("statusLabel")}: </span>
            <span className={appt.status === "no_show" ? "text-red-text-2" : ""}>
              {appt.pendingApproval ? t("pendingApproval") : t(`status.${appt.status}`)}
            </span>
          </p>
          {appt.seriesPosition && (
            <p className="text-[14px] text-muted">
              {t("seriesPosition", {
                n: formatNumber(appt.seriesPosition.n, locale),
                total: formatNumber(appt.seriesPosition.total, locale),
              })}
            </p>
          )}
          {appt.note && <p className="text-ink-2">{appt.note}</p>}
          {error && (
            <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
              {error}
            </p>
          )}

          {mode === "move" && (
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[13px] text-muted">{t("new.date")}</span>
                  <DateInput
                    dir="ltr"
                    value={date}
                    onChange={(e) => {
                      setWarning(null);
                      setDate(e.target.value);
                    }}
                    className={`${field} num`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[13px] text-muted">{t("new.clock")}</span>
                  <input
                    type="time"
                    dir="ltr"
                    value={time}
                    onChange={(e) => {
                      setWarning(null);
                      setTime(e.target.value);
                    }}
                    className={`${field} num`}
                  />
                </label>
              </div>
              {practitioners.length > 1 && (
                <label className="flex flex-col gap-1">
                  <span className="text-[13px] text-muted">{t("new.practitioner")}</span>
                  <select
                    value={doc}
                    onChange={(e) => {
                      setWarning(null);
                      setDoc(e.target.value);
                    }}
                    className={field}
                  >
                    {practitioners.map((p) => (
                      <option key={p.memberId} value={p.memberId}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {warning && (
                <div
                  role="alert"
                  className="flex flex-col gap-2 rounded-control bg-amber-bg px-3 py-2 text-[14px] text-amber-text"
                >
                  <p>{warning}</p>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => moveNow(true)}
                    className="self-start rounded-button border border-amber-fill bg-surface px-3 py-1.5 font-medium"
                  >
                    {t("new.moveAnyway")}
                  </button>
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={pending || !date || !time}
                  onClick={() => moveNow(false)}
                  className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
                >
                  {t("move.confirm")}
                </button>
                <button
                  type="button"
                  onClick={() => setMode("view")}
                  className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
                >
                  {t("cancel")}
                </button>
              </div>
            </div>
          )}

          {mode === "cancel" && (
            <div
              role="alertdialog"
              aria-label={t("cancelAppt.title")}
              className="rounded-card border border-line p-3"
            >
              <p className="font-medium">{t("cancelAppt.title")}</p>
              <p className="mt-0.5 text-[14px] text-muted">{t("cancelAppt.body")}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => startTransition(async () => finish(await cancelAppointmentAction(appt.id)))}
                  className="rounded-button bg-red-fill px-3 py-1.5 font-medium text-white disabled:opacity-60"
                >
                  {t("cancelAppt.confirm")}
                </button>
                {appt.seriesId && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => startTransition(async () => finish(await cancelSeriesAction(appt.id)))}
                    className="rounded-button bg-red-fill px-3 py-1.5 font-medium text-white disabled:opacity-60"
                  >
                    {t("cancelAppt.confirmSeries")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMode("view")}
                  className="rounded-button border border-line-strong px-3 py-1.5 font-medium hover:bg-surface-2"
                >
                  {t("cancelAppt.keep")}
                </button>
              </div>
            </div>
          )}

          {mode === "leave" && (
            <div
              role="alertdialog"
              aria-label={t("leave.title")}
              className="rounded-card border border-line p-3"
            >
              <p className="font-medium">{t("leave.title")}</p>
              <p className="mt-0.5 text-[14px] text-muted">{t("leave.body")}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => startTransition(async () => finish(await leaveWithoutVisitAction(appt.id)))}
                  className="rounded-button bg-red-fill px-3 py-1.5 font-medium text-white disabled:opacity-60"
                >
                  {t("leave.confirm")}
                </button>
                <button
                  type="button"
                  onClick={() => setMode("view")}
                  className="rounded-button border border-line-strong px-3 py-1.5 font-medium hover:bg-surface-2"
                >
                  {t("cancel")}
                </button>
              </div>
            </div>
          )}

          {mode === "view" && (
            <div className="flex flex-wrap items-center gap-2">
              {canManage && appt.status === "arrived" && (
                <button
                  type="button"
                  onClick={() => setMode("leave")}
                  className="rounded-button border border-line-strong px-3 py-1.5 font-medium hover:bg-surface-2"
                >
                  {t("leave.button")}
                </button>
              )}
              {canConfirm && undoable && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => finish(await undoFlowAction(appt.id, appt.status)))
                  }
                  className="rounded-button border border-line-strong px-3 py-1.5 font-medium hover:bg-surface-2 disabled:opacity-60"
                >
                  {t(`undo.${undoable}`)}
                </button>
              )}
              {movable && (
                <button
                  type="button"
                  onClick={() => setMode("move")}
                  className="rounded-button border border-line-strong px-3 py-1.5 font-medium hover:bg-surface-2"
                >
                  {t("move.button")}
                </button>
              )}
              {movable && (
                <button
                  type="button"
                  onClick={() => setMode("cancel")}
                  className="rounded-button border border-line-strong px-3 py-1.5 font-medium hover:bg-surface-2"
                >
                  {t("cancelAppt.button")}
                </button>
              )}
              {!appt.pendingApproval && canConfirm && appt.status === "booked" && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => startTransition(async () => finish(await confirmAppointmentAction(appt.id)))}
                  className="rounded-button bg-brand px-3 py-1.5 font-medium text-white hover:bg-brand-hover"
                >
                  {t("confirm")}
                </button>
              )}
              {noShowAllowed && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => startTransition(async () => finish(await markNoShowAction(appt.id)))}
                  className="rounded-button border border-line-strong px-3 py-1.5 font-medium text-red-text-2 hover:bg-surface-2"
                >
                  {t("noShow")}
                </button>
              )}
              <Link
                href={patientHref(appt.patient.id, { back: here })}
                className="ms-auto text-[14px] text-muted underline hover:text-ink"
              >
                {t("openPatient")}
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
