"use client";

import { DateInput } from "@/components/ui/date-input";
import { canSearch } from "@/lib/fold";
import { formatFileNo } from "@/lib/format";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPatientAction } from "@/features/patients/actions";
import { linkPlanItemAction } from "@/features/plans/actions";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatNumber, formatPhone, formatTime, normalizePhone } from "@/lib/format";
import { dateKeyOf, localToUtc, minutesOfDay, parseHm } from "@/lib/tz";
import {
  createAppointmentAction,
  createScheduleAction,
  findSlotsAction,
  getBookingOptionsAction,
  packageHintAction,
  searchPatientsAction,
  type BookingOptions,
  type SlotDto,
} from "./actions";
import { ScheduleEditor, type ScheduleValue } from "./schedule-editor";
import type { PatientHit } from "./service";

export const OPEN_EVENT = "open-new-appointment";
export type OpenDetail =
  | {
      practitionerId?: string;
      startsAt?: string;
      slotDay?: string;
      /** Booking from the patient's record or a plan item: the patient is already chosen. */
      patient?: PatientHit;
      /** The treatment-plan item this visit is for; it becomes «booked» when the visit is created. */
      planItemId?: string;
    }
  | undefined;

const field = "rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand";
const looksLikePhone = (q: string) => /^[\d٠-٩\s+]{6,}$/.test(q.trim());

type Chosen = { practitionerId: string; start: string };

/** The «موعد جديد» button plus the booking dialog (opened by it, by `N`, or by a click on the calendar). */
export function NewAppointment({ className, children }: { className: string; children?: React.ReactNode }) {
  const t = useTranslations("Appointments.new");
  const tc = useTranslations("Appointments");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [options, setOptions] = useState<BookingOptions | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PatientHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const tp = useTranslations("Patients");
  const [optIn, setOptIn] = useState(false);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [consent, setConsent] = useState(false);
  const [changeService, setChangeService] = useState(false);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  /** Set when the visit is booked as a ready bundle; `serviceIds` then holds the one service of it. */
  const [bundleId, setBundleId] = useState<string | null>(null);
  const [slots, setSlots] = useState<SlotDto[] | "failed" | null>(null);
  const [slotRetry, setSlotRetry] = useState(0);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [manual, setManual] = useState(false);
  const [manualDate, setManualDate] = useState("");
  const [manualTime, setManualTime] = useState("");
  const [manualDoc, setManualDoc] = useState("");
  const [note, setNote] = useState("");
  const [reminder, setReminder] = useState(true);
  const [hint, setHint] = useState<{ nth: number; total: number } | null>(null);
  const [roomId, setRoomId] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleValue | null>(null);
  /** Blocked time or a busy room: staff may book anyway after seeing this. */
  const [warning, setWarning] = useState<{ error: "blocked" | "room_busy"; reason?: string } | null>(null);
  const [series, setSeries] = useState<{
    placed: number;
    failed: { startsAt: string; error: string; reason?: string }[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const preset = useRef<OpenDetail>(undefined);

  const reset = useCallback(() => {
    setPatient(null);
    setQuery("");
    setHits([]);
    setSearched(false);
    setCreating(false);
    setNewName("");
    setConsent(false);
    setOptIn(false);
    setDuplicateId(null);
    setLookupFailed(false);
    setServiceIds([]);
    setBundleId(null);
    setChangeService(false);
    setSlots(null);
    setChosen(null);
    setManual(false);
    setNote("");
    setReminder(true);
    setRoomId("");
    setHint(null);
    setRepeat(false);
    setSchedule(null);
    setWarning(null);
    setSeries(null);
    setError(null);
  }, []);

  const open = useCallback(
    (detail?: OpenDetail) => {
      reset();
      preset.current = detail;
      if (detail?.patient) setPatient(detail.patient);
      if (detail?.startsAt) {
        const at = new Date(detail.startsAt);
        setManual(true);
        setManualDate(dateKeyOf(at));
        const m = minutesOfDay(at);
        setManualTime(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
        setManualDoc(detail.practitionerId ?? "");
      } else {
        setManualDate(detail?.slotDay ?? dateKeyOf(new Date()));
        setManualTime("");
        setManualDoc(detail?.practitionerId ?? "");
      }
      dialog.current?.showModal();
      // The first thing to fill in, not the close button (nothing to focus when the patient is already chosen).
      requestAnimationFrame(() => searchInput.current?.focus());
      getBookingOptionsAction().then((res) => {
        if (res.ok && "services" in res) {
          setOptions({
            services: res.services,
            bundles: res.bundles,
            practitioners: res.practitioners,
            rooms: res.rooms,
          });
          setLoadError(false);
          setManualDoc((d) => d || res.practitioners[0]?.memberId || "");
        } else setLoadError(true);
      });
    },
    [reset],
  );

  // Open from the calendar (a click on a free spot) and with the N key.
  useEffect(() => {
    // The shell renders one instance for the sidebar and one for the phone top bar; only the visible one answers.
    const visible = () => trigger.current !== null && trigger.current.offsetParent !== null;
    const onOpen = (e: Event) => {
      if (visible()) open((e as CustomEvent<OpenDetail>).detail);
    };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable);
      if (
        visible() &&
        e.key.toLowerCase() === "n" &&
        !typing &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !dialog.current?.open
      ) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Debounced patient search.
  useEffect(() => {
    if (patient || !canSearch(query)) return;
    let current = true;
    const handle = setTimeout(async () => {
      const res = await searchPatientsAction(query).catch(() => null);
      if (!current) return;
      const matches =
        res?.ok && "hits" in res ? res.hits.filter((h) => !duplicateId || h.id === duplicateId) : null;
      if (!matches || (duplicateId && !matches.length)) {
        setLookupFailed(true);
        return;
      }
      setHits(matches);
      setSearched(true);
    }, 250);
    return () => {
      current = false;
      clearTimeout(handle);
    };
  }, [query, patient, duplicateId, retry]);

  // The first one picked is the visit's main service; the rest are added to the same block.
  const serviceId = serviceIds[0] ?? null;
  const extrasKey = serviceIds.slice(1).join(",");

  // Nearest slots once a service is picked.
  useEffect(() => {
    if (!serviceId) return;
    let cancelled = false;
    const day = preset.current?.slotDay;
    const from = day ? new Date(Math.max(Date.now(), localToUtc(day, 0).getTime())).toISOString() : undefined;
    findSlotsAction({
      serviceId,
      extraServiceIds: extrasKey ? extrasKey.split(",") : [],
      from,
      practitionerId: preset.current?.practitionerId,
    })
      .catch(() => null)
      .then((res) => {
        if (cancelled) return;
        setSlots(
          res?.ok && "slots" in res
            ? res.slots.filter((slot) => !day || dateKeyOf(new Date(slot.start)) === day)
            : "failed",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [serviceId, extrasKey, slotRetry]);

  // "Session 3 of 8" when the patient has a package for this service.
  useEffect(() => {
    if (!patient || !serviceId) return;
    let cancelled = false;
    packageHintAction({ patientId: patient.id, serviceId }).then((res) => {
      if (!cancelled) setHint(res.ok && "hint" in res && res.hint ? res.hint : null);
    });
    return () => {
      cancelled = true;
    };
  }, [patient, serviceId]);

  const service = options?.services.find((s) => s.id === serviceId) ?? null;
  const docName = (id: string) => options?.practitioners.find((p) => p.memberId === id)?.name ?? "";
  const slotLabel = (s: Chosen) => {
    const d = new Date(s.start);
    return `${formatDate(d, locale, { weekday: true, withYear: false })} · ${formatTime(d, locale)} · ${docName(s.practitionerId)}`;
  };

  const manualChoice: Chosen | null =
    manual && manualDate && manualTime && manualDoc && /^\d{2}:\d{2}$/.test(manualTime)
      ? { practitionerId: manualDoc, start: localToUtc(manualDate, parseHm(manualTime)).toISOString() }
      : null;
  const pick = manual ? manualChoice : chosen;
  const ready = Boolean(patient && service && pick && (!repeat || (schedule && schedule.count > 0)));

  async function createNewPatient() {
    setError(null);
    setSaving(true);
    const res = await createPatientAction({
      nameAr: newName,
      phone: query,
      dataConsent: consent,
      whatsappOptIn: optIn,
    }).catch(() => null);
    setSaving(false);
    if (!res) {
      setError(t("errors.unknown"));
      return;
    }
    if (res.ok && res.id) {
      setPatient({
        id: res.id,
        nameAr: newName.trim(),
        nameEn: null,
        phone: normalizePhone(query) ?? query,
        fileNo: 0,
        allergies: [],
      });
      setCreating(false);
    } else if (!res.ok && res.error === "duplicate") {
      setDuplicateId(res.existing.id);
      setHits([]);
      setSearched(false);
      setCreating(false);
    } else if (!res.ok && res.error === "validation") {
      setError(
        res.fields.dataConsent
          ? t("errors.consent")
          : res.fields.phone
            ? t("errors.phone")
            : t("errors.name"),
      );
    } else setError(t("errors.unknown"));
  }

  function failWith(res: { error: string; reason?: string }) {
    if (res.error === "blocked" || res.error === "room_busy") {
      setWarning({ error: res.error, reason: res.reason });
      return;
    }
    setError(t(`errors.${res.error}` as "errors.unknown"));
  }

  function submit(override = false) {
    if (!ready || !patient || !service || !pick) return;
    setError(null);
    setWarning(null);
    startTransition(async () => {
      const common = {
        patientId: patient.id,
        serviceId: service.id,
        extraServiceIds: serviceIds.slice(1),
        bundleId,
        practitionerId: pick.practitionerId,
        startsAt: pick.start,
        note,
        reminderOptIn: reminder,
        roomId: roomId || null,
        overrideBlock: override,
        overrideRoom: override,
      };
      if (repeat && schedule) {
        const res = await createScheduleAction({
          ...common,
          days: schedule.days,
          end: schedule.end,
          skip: schedule.skip,
        });
        if (res.ok && "placed" in res) {
          if (preset.current?.planItemId)
            await linkPlanItemAction({ itemId: preset.current.planItemId, appointmentId: res.id });
          router.refresh();
          // Some visits couldn't be placed (taken since the preview): show which, then let staff close.
          if (res.failed.length > 0) setSeries({ placed: res.placed, failed: res.failed });
          else dialog.current?.close();
          return;
        }
        if (!res.ok) failWith(res);
        return;
      }
      const res = await createAppointmentAction(common);
      if (res.ok) {
        // Booked for a plan item: link them (the item turns «booked»).
        if (preset.current?.planItemId && "id" in res)
          await linkPlanItemAction({ itemId: preset.current.planItemId, appointmentId: res.id });
        dialog.current?.close();
        router.refresh();
        return;
      }
      failWith(res);
    });
  }

  return (
    <>
      <button ref={trigger} type="button" onClick={() => open()} className={className}>
        {children ?? (
          <>
            {t("button")}
            <kbd className="ms-2 rounded-chip bg-white/20 px-1.5 text-[12px]">N</kbd>
          </>
        )}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="new-appt-title"
        className="m-auto w-full max-w-xl max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none rounded-dialog border border-line bg-surface p-0 shadow-[0_24px_60px_rgba(0,0,0,.18)] backdrop:bg-black/30"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(false);
          }}
          className="flex max-h-[90vh] flex-col"
        >
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <h2 id="new-appt-title" className="text-[18px] font-semibold">
              {t("title")}
            </h2>
            <button
              type="button"
              aria-label={tc("close")}
              onClick={() => dialog.current?.close()}
              className="rounded-control px-2 py-1 text-muted hover:bg-surface-2"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-6 py-5">
            {loadError && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
                {t("errors.load")}
              </p>
            )}

            <section aria-label={t("patient")} className="flex flex-col gap-2">
              <span className="text-[14px] font-medium">{t("patient")}</span>
              {patient ? (
                <div className="flex items-center gap-3 rounded-card border border-line px-3 py-2.5">
                  <span className="flex-1">
                    <span className="block text-[16px] font-medium">{patient.nameAr}</span>
                    <span dir="ltr" className="num block text-start text-[14px] text-muted">
                      {formatPhone(patient.phone)}
                    </span>
                  </span>
                  {patient.allergies.length > 0 && (
                    <span className="rounded-chip bg-red-bg px-2 py-0.5 text-[13px] text-red-text">
                      {tc("allergy", { list: patient.allergies.join("، ") })}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setPatient(null)}
                    className="text-[14px] text-muted hover:text-ink"
                  >
                    {t("change")}
                  </button>
                </div>
              ) : (
                <>
                  <input
                    ref={searchInput}
                    disabled={saving}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setConsent(false);
                      setOptIn(false);
                      setDuplicateId(null);
                      setLookupFailed(false);
                      setError(null);
                      setCreating(false);
                      setSearched(false);
                      setHits([]);
                    }}
                    placeholder={t("searchPlaceholder")}
                    aria-label={t("patient")}
                    autoComplete="off"
                    className={field}
                  />
                  {lookupFailed && (
                    <div role="alert">
                      {tp("lookupFailed")}{" "}
                      <button
                        type="button"
                        className="underline"
                        onClick={() => {
                          setLookupFailed(false);
                          setRetry((n) => n + 1);
                        }}
                      >
                        {tp("retryLookup")}
                      </button>
                    </div>
                  )}
                  {duplicateId && !lookupFailed && <p role="status">{tp("verifyMatch")}</p>}
                  {hits.length > 0 && (
                    <ul className="divide-y divide-line-soft rounded-card border border-line">
                      {hits.map((h) => (
                        <li key={h.id}>
                          <button
                            type="button"
                            onClick={() => setPatient(h)}
                            className="flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-surface-3"
                          >
                            <span className="flex-1 text-[16px] font-medium">
                              {h.nameAr} · {tp("fileNo")} {formatFileNo(h.fileNo, locale)}
                            </span>
                            {h.allergies.length > 0 && (
                              <span className="rounded-chip bg-red-bg px-2 py-0.5 text-[13px] text-red-text">
                                {tc("allergy", { list: h.allergies.join("، ") })}
                              </span>
                            )}
                            <span dir="ltr" className="num text-[14px] text-muted">
                              {formatPhone(h.phone)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {searched && hits.length === 0 && looksLikePhone(query) && !creating && (
                    <button
                      type="button"
                      onClick={() => setCreating(true)}
                      className="self-start rounded-button border border-dashed border-brand px-3 py-2 text-[15px] text-brand"
                    >
                      + {t("newPatientWithNumber")}
                    </button>
                  )}
                  {searched && hits.length === 0 && !looksLikePhone(query) && (
                    <p className="text-[14px] text-muted">{t("noPatient")}</p>
                  )}
                  {creating && (
                    <div className="flex flex-col gap-2 rounded-card border border-line p-3">
                      <input
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder={t("newName")}
                        aria-label={t("newName")}
                        className={field}
                      />
                      <label className="flex items-center gap-2 text-[14px]">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                          className="size-4"
                        />
                        {t("consent")}
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} />
                        {tp("whatsappOptIn")}
                      </label>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={createNewPatient}
                        className="self-start rounded-button border border-line-strong px-3 py-1.5 font-medium hover:bg-surface-2"
                      >
                        {t("savePatient")}
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>

            <section aria-label={t("service")} className="flex flex-col gap-2">
              <span className="text-[14px] font-medium">{t("service")}</span>
              <div className="flex flex-wrap gap-2">
                {options?.services
                  .filter((s) => !service || changeService || (!bundleId && serviceIds.includes(s.id)))
                  .map((s) => {
                    const on = !bundleId && serviceIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          // The list is open for more than one: a tap ticks or unticks.
                          if (service && !changeService) return setChangeService(true);
                          const picked = bundleId ? [] : serviceIds;
                          setBundleId(null);
                          setServiceIds(on ? picked.filter((id) => id !== s.id) : [...picked, s.id]);
                          setSlots(null);
                          setChosen(null);
                        }}
                        className={`rounded-button border px-3 py-2 text-start ${on ? "border-brand bg-surface-2" : "border-line-strong hover:bg-surface-3"}`}
                      >
                        <span className="block text-[15px] font-medium">
                          {on && serviceIds.length > 1 ? "✓ " : ""}
                          {locale === "en" && s.nameEn ? s.nameEn : s.nameAr}
                        </span>
                        <span className="num block text-[13px] text-muted">
                          {tc("minutes", { n: formatNumber(s.durationMin, locale) })} ·{" "}
                          {formatMoney(s.priceFils, locale)}
                        </span>
                      </button>
                    );
                  })}
                {options?.bundles
                  .flatMap((b) => b.lines.map((line) => ({ b, line })))
                  .filter(
                    ({ b, line }) =>
                      !service || changeService || (bundleId === b.id && serviceId === line.serviceId),
                  )
                  .map(({ b, line }) => {
                    const on = bundleId === b.id && serviceId === line.serviceId;
                    return (
                      <button
                        key={`${b.id}:${line.serviceId}`}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          if (service && !changeService) return setChangeService(true);
                          setBundleId(on ? null : b.id);
                          setServiceIds(on ? [] : [line.serviceId]);
                          setSlots(null);
                          setChosen(null);
                        }}
                        className={`rounded-button border px-3 py-2 text-start ${on ? "border-brand bg-surface-2" : "border-line-strong hover:bg-surface-3"}`}
                      >
                        <span className="block text-[15px] font-medium">
                          {locale === "en" && b.nameEn ? b.nameEn : b.nameAr}
                        </span>
                        <span className="num block text-[13px] text-muted">
                          {b.lines.length > 1 &&
                            `${locale === "en" && line.nameEn ? line.nameEn : line.nameAr} · `}
                          {t("bundleSessions", {
                            n: formatNumber(
                              b.lines.reduce((n, l) => n + l.sessions, 0),
                              locale,
                            ),
                          })}{" "}
                          · {formatMoney(b.priceFils, locale)}
                        </span>
                      </button>
                    );
                  })}
                {service && (
                  <button
                    type="button"
                    className="min-h-11 text-brand underline"
                    onClick={() => setChangeService(!changeService)}
                  >
                    {changeService ? t("doneServices") : t("addOrChange")}
                  </button>
                )}
                {options && options.services.length === 0 && (
                  <p className="text-[14px] text-muted">{t("noServices")}</p>
                )}
              </div>
              {serviceIds.length > 1 && (
                <p role="status" className="num text-[14px] text-muted">
                  {t("totalMinutes", {
                    n: formatNumber(
                      (options?.services ?? [])
                        .filter((s) => serviceIds.includes(s.id))
                        .reduce((sum, s) => sum + s.durationMin, 0),
                      locale,
                    ),
                  })}
                </p>
              )}
            </section>

            <section aria-label={t("time")} className="flex flex-col gap-2">
              <span className="text-[14px] font-medium">{t("time")}</span>
              {!service && <p className="text-[14px] text-muted">{t("pickServiceFirst")}</p>}
              {hint && patient && service && (
                <p role="status" className="rounded-control bg-surface-2 px-3 py-2 text-[14px]">
                  {t("packageHint", {
                    nth: formatNumber(hint.nth, locale),
                    total: formatNumber(hint.total, locale),
                  })}
                </p>
              )}
              {service && !manual && (
                <div className="flex flex-col gap-2">
                  {slots === null && <p className="text-[14px] text-muted">{t("loadingSlots")}</p>}
                  {slots === "failed" && (
                    <div role="alert">
                      <span className="text-red-text">{t("errors.unknown")}</span>{" "}
                      <button
                        type="button"
                        className="min-h-11 underline"
                        onClick={() => {
                          setSlots(null);
                          setSlotRetry((n) => n + 1);
                        }}
                      >
                        {tp("retryLookup")}
                      </button>
                    </div>
                  )}
                  {Array.isArray(slots) && slots.length === 0 && (
                    <p className="text-[14px] text-muted">{t("noSlots")}</p>
                  )}
                  {Array.isArray(slots) &&
                    slots.map((s) => {
                      const selected =
                        chosen?.start === s.start && chosen.practitionerId === s.practitionerId;
                      return (
                        <button
                          key={`${s.practitionerId}-${s.start}`}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setChosen({ practitionerId: s.practitionerId, start: s.start })}
                          className={`flex items-center gap-3 rounded-button border px-3 py-2 text-start ${selected ? "border-brand bg-surface-2" : "border-line-strong hover:bg-surface-3"}`}
                        >
                          <span className="num w-16 shrink-0 text-[17px] font-semibold">
                            {formatTime(new Date(s.start), locale)}
                          </span>
                          <span className="min-w-0 text-[14px] leading-tight text-muted">
                            <span className="num block">
                              {formatDate(new Date(s.start), locale, { weekday: true, withYear: false })}
                            </span>
                            <span className="block truncate">{docName(s.practitionerId)}</span>
                          </span>
                        </button>
                      );
                    })}
                </div>
              )}
              {service && (
                <button
                  type="button"
                  onClick={() => setManual((m) => !m)}
                  className="self-start text-[14px] text-muted underline hover:text-ink"
                >
                  {manual ? t("backToSlots") : t("pickOther")}
                </button>
              )}
              {service && manual && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("date")}</span>
                    <DateInput
                      dir="ltr"
                      value={manualDate}
                      onChange={(e) => setManualDate(e.target.value)}
                      className={`${field} num`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("clock")}</span>
                    <input
                      type="time"
                      dir="ltr"
                      value={manualTime}
                      onChange={(e) => setManualTime(e.target.value)}
                      className={`${field} num`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("practitioner")}</span>
                    <select
                      value={manualDoc}
                      onChange={(e) => setManualDoc(e.target.value)}
                      className={field}
                    >
                      {options?.practitioners.map((p) => (
                        <option key={p.memberId} value={p.memberId}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </section>

            {options && options.rooms.length > 0 && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("room")}</span>
                <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className={field}>
                  <option value="">{t("noRoom")}</option>
                  {options.rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <details>
              <summary className="cursor-pointer py-3 font-medium">
                {tc("moreOptions")}
                {repeat && " · " + t("repeatSchedule")}
              </summary>
              <div className="grid gap-4">
                <div className="flex flex-col gap-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[14px] font-medium">{t("repeat")}</span>
                    <select
                      value={repeat ? "schedule" : "once"}
                      onChange={(e) => {
                        setRepeat(e.target.value === "schedule");
                        setSchedule(null);
                      }}
                      className={field}
                    >
                      <option value="once">{t("repeatNone")}</option>
                      <option value="schedule">{t("repeatSchedule")}</option>
                    </select>
                  </label>
                  {repeat &&
                    (pick && service ? (
                      <ScheduleEditor
                        start={pick.start}
                        serviceId={service.id}
                        extraServiceIds={serviceIds.slice(1)}
                        practitionerId={pick.practitionerId}
                        roomId={roomId || null}
                        onChange={setSchedule}
                      />
                    ) : (
                      <p className="text-[13px] text-muted">{t("schedule.pickFirst")}</p>
                    ))}
                </div>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[14px] font-medium">{t("note")}</span>
                  <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    rows={2}
                    maxLength={500}
                    className={field}
                  />
                </label>
              </div>
            </details>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={reminder}
                onChange={(e) => setReminder(e.target.checked)}
                className="size-4"
              />
              <span>{t("reminder")}</span>
            </label>

            {warning && (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-control bg-amber-bg px-3 py-2 text-[14px] text-amber-text"
              >
                <p>
                  {warning.error === "blocked"
                    ? t("blockedWarning", { reason: warning.reason ?? "" })
                    : t("roomBusyWarning")}
                </p>
                <button
                  type="button"
                  onClick={() => submit(true)}
                  disabled={pending}
                  className="self-start rounded-button border border-amber-fill px-3 py-1.5 font-medium hover:bg-surface"
                >
                  {t("bookAnyway")}
                </button>
              </div>
            )}
            {series && (
              <div
                role="status"
                className="flex flex-col gap-2 rounded-control bg-surface-2 px-3 py-2 text-[14px]"
              >
                <p className="font-medium">{t("seriesDone", { n: formatNumber(series.placed, locale) })}</p>
                <p>{t("seriesFailed")}</p>
                <ul className="list-disc ps-5">
                  {series.failed.map((f) => (
                    <li key={f.startsAt} className="num">
                      {formatDate(new Date(f.startsAt), locale, { weekday: true })} ·{" "}
                      {f.error === "blocked"
                        ? t("blockedWarning", { reason: f.reason ?? "" })
                        : t(`errors.${f.error}`)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {error && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
                {error}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3 border-t border-line bg-surface-3 px-6 py-3.5">
            <span className="num flex-1 text-[14px] text-muted">
              {ready && patient && pick ? `${patient.nameAr} · ${slotLabel(pick)}` : t("summaryEmpty")}
            </span>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
            >
              {tc("cancel")}
            </button>
            <button
              type={series ? "button" : "submit"}
              onClick={series ? () => dialog.current?.close() : undefined}
              disabled={series ? false : !ready || pending}
              className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {series
                ? t("done")
                : pending
                  ? t("booking")
                  : repeat && schedule
                    ? t("bookSeries", { n: formatNumber(schedule.count, locale) })
                    : t("book")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
