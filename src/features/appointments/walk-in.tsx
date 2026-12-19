"use client";

import { formatFileNo } from "@/lib/format";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPatientAction } from "@/features/patients/actions";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatMoney, formatNumber, formatPhone, normalizePhone } from "@/lib/format";
import { getBookingOptionsAction, searchPatientsAction, walkInAction, type BookingOptions } from "./actions";
import type { PatientHit } from "./service";

const looksLikePhone = (q: string) => /^[\d٠-٩\s+]{6,}$/.test(q.trim());
const field = "rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand";

/** «زائر بدون موعد»: an existing patient arrives now; they get the first free practitioner and show as arrived. */
export function WalkIn({ className }: { className: string }) {
  const t = useTranslations("Appointments.walkIn");
  const tc = useTranslations("Appointments");
  const tn = useTranslations("Appointments.new");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState<BookingOptions | null>(null);
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PatientHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [doctor, setDoctor] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const tp = useTranslations("Patients");
  const [optIn, setOptIn] = useState(false);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [consent, setConsent] = useState(false);
  const [pending, start] = useTransition();

  function open() {
    setPatient(null);
    setQuery("");
    setHits([]);
    setSearched(false);
    setServiceIds([]);
    setDoctor("");
    setError(null);
    setCreating(false);
    setNewName("");
    setConsent(false);
    setOptIn(false);
    setDuplicateId(null);
    setLookupFailed(false);
    dialog.current?.showModal();
    // The first thing to fill in, not the close button (nothing to focus when the patient is already chosen).
    requestAnimationFrame(() => searchInput.current?.focus());
    getBookingOptionsAction().then((res) => {
      if (res.ok && "services" in res)
        setOptions({ services: res.services, practitioners: res.practitioners, rooms: res.rooms });
    });
  }

  useEffect(() => {
    if (patient || query.trim().length < 2) return;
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
      setError(tn("errors.unknown"));
      return;
    }
    const phone = normalizePhone(query) ?? query;
    if (res.ok && res.id) {
      setPatient({ id: res.id, nameAr: newName.trim(), nameEn: null, phone, fileNo: 0, allergies: [] });
      setCreating(false);
    } else if (!res.ok && res.error === "duplicate") {
      setDuplicateId(res.existing.id);
      setHits([]);
      setSearched(false);
      setCreating(false);
    } else if (!res.ok && res.error === "validation") {
      setError(
        res.fields.dataConsent
          ? tn("errors.consent")
          : res.fields.phone
            ? tn("errors.phone")
            : tn("errors.name"),
      );
    } else setError(tn("errors.unknown"));
  }

  function submit() {
    const [serviceId, ...extraServiceIds] = serviceIds;
    if (!patient || !serviceId) return;
    setError(null);
    start(async () => {
      const res = await walkInAction({
        patientId: patient.id,
        serviceId,
        extraServiceIds,
        practitionerId: doctor || undefined,
      });
      if (res.ok) {
        dialog.current?.close();
        router.refresh();
        return;
      }
      const key = `errors.${res.error}`;
      setError(tn.has(key) ? tn(key as "errors.unknown") : tn("errors.unknown"));
    });
  }

  return (
    <>
      <button type="button" onClick={open} className={className}>
        {t("button")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="walk-in-title"
        className="m-auto w-full max-w-md max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none rounded-dialog border border-line bg-surface p-0 shadow-[0_24px_60px_rgba(0,0,0,.18)] backdrop:bg-black/30"
      >
        <form
          className="flex max-h-[90vh] flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <div>
              <h2 id="walk-in-title" className="text-[18px] font-semibold">
                {t("title")}
              </h2>
              <p className="text-[14px] text-muted">{t("hint")}</p>
            </div>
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
            <section className="flex flex-col gap-2" aria-label={t("patient")}>
              <span className="text-[14px] font-medium">{t("patient")}</span>
              {patient ? (
                <div className="flex items-center gap-3 rounded-card border border-line px-3 py-2.5">
                  <span className="flex-1 text-[16px] font-medium">{patient.nameAr}</span>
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
                      setSearched(false);
                      setHits([]);
                    }}
                    placeholder={t("search")}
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
                              <span className="text-red-text">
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
                      + {tn("newPatientWithNumber")}
                    </button>
                  )}
                  {searched && hits.length === 0 && !looksLikePhone(query) && (
                    <p className="text-[14px] text-muted">{t("noMatch")}</p>
                  )}
                  {creating && (
                    <div className="flex flex-col gap-2 rounded-card border border-line p-3">
                      <input
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder={tn("newName")}
                        aria-label={tn("newName")}
                        className={field}
                      />
                      <label className="flex items-center gap-2 text-[14px]">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                          className="size-4"
                        />
                        {tn("consent")}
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
                        {tn("savePatient")}
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
            <section className="flex flex-col gap-2" aria-label={t("service")}>
              <span className="text-[14px] font-medium">{t("service")}</span>
              <div className="flex flex-wrap gap-2">
                {options?.services.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={serviceIds.includes(s.id)}
                    onClick={() =>
                      setServiceIds((ids) =>
                        ids.includes(s.id) ? ids.filter((id) => id !== s.id) : [...ids, s.id],
                      )
                    }
                    className={`rounded-button border px-3 py-2 text-start ${serviceIds.includes(s.id) ? "border-brand bg-surface-2" : "border-line-strong hover:bg-surface-3"}`}
                  >
                    <span className="block text-[15px] font-medium">
                      {serviceIds.includes(s.id) ? "✓ " : ""}
                      {locale === "en" && s.nameEn ? s.nameEn : s.nameAr}
                    </span>
                    <span className="num block text-[13px] text-muted">
                      {tc("minutes", { n: formatNumber(s.durationMin, locale) })} ·{" "}
                      {formatMoney(s.priceFils, locale)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
            {options?.practitioners.length === 1 && (
              <p>
                {t("doctor")} · {options.practitioners[0].name}
              </p>
            )}{" "}
            {options && options.practitioners.length > 1 && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("doctor")}</span>
                <select value={doctor} onChange={(e) => setDoctor(e.target.value)} className={field}>
                  <option value="">{t("anyDoctor")}</option>
                  {options.practitioners.map((p) => (
                    <option key={p.memberId} value={p.memberId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {error && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
                {error}
              </p>
            )}
          </div>
          <div className="flex items-center justify-end gap-3 border-t border-line bg-surface-3 px-6 py-3.5">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
            >
              {tc("cancel")}
            </button>
            <button
              type="submit"
              disabled={!patient || serviceIds.length === 0 || pending}
              className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {pending ? t("registering") : t("register")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
