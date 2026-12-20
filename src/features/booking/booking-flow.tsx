"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatNumber, formatTime } from "@/lib/format";
import { SlotPicker } from "./slot-picker";
import { TurnstileWidget } from "./turnstile-widget";

export type FlowService = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  durationMin: number;
  /** Null when the clinic hides prices from patients. */
  priceFils: number | null;
  /** Set on a ready bundle: the visit booked is for `serviceId`, and `id` is the bundle's. */
  bundle?: { serviceId: string; sessions: number };
};
export type FlowDoctor = { id: string; name: string };

const field =
  "min-h-11 rounded-button border border-line-strong bg-surface px-3 py-2.5 text-[16px] focus:border-brand";
const card = "rounded-card border border-line bg-surface p-5";

/** The public booking page: service → practitioner → day and time → name and phone → confirm. */
export function BookingFlow({
  services,
  doctors,
  turnstileSiteKey,
  branchName,
  approval,
  branchId = null,
}: {
  services: FlowService[];
  doctors: FlowDoctor[];
  turnstileSiteKey: string | null;
  /** Set when the clinic has more than one branch (phase 6): sent with every booking call. */
  branchName?: string;
  approval: boolean;
  branchId?: string | null;
}) {
  const t = useTranslations("Book");
  const locale = useLocale() as Locale;
  const router = useRouter();
  // In the order picked: the first is the booking's main service.
  const [serviceIds, setServiceIds] = useState<string[]>(services.length === 1 ? [services[0].id] : []);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [whatsapp, setWhatsapp] = useState(false);
  const [editingService, setEditingService] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onToken = useCallback((v: string | null) => setToken(v), []);
  const chosen = serviceIds.flatMap((id) => services.find((s) => s.id === id) ?? []);
  const service = chosen[0] ?? null;
  const extraServiceIds = serviceIds.slice(1);
  const bundleId = service?.bundle ? service.id : null;
  const realServiceId = service?.bundle?.serviceId ?? service?.id;
  const price = chosen.every((s) => s.priceFils !== null)
    ? chosen.reduce((sum, s) => sum + (s.priceFils ?? 0), 0)
    : null;
  const minutes = chosen.reduce((sum, s) => sum + s.durationMin, 0);
  const needsCaptcha = Boolean(turnstileSiteKey);
  const ready = Boolean(
    service && start && name.trim().length >= 2 && phone.trim() && consent && (!needsCaptcha || token),
  );

  async function submit() {
    if (!service || !start) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(branchId ? `/api/book?branch=${branchId}` : "/api/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceId: realServiceId,
          extraServiceIds,
          bundleId,
          practitionerId: doctorId,
          startsAt: start,
          name,
          phone,
          consent,
          whatsappOptIn: whatsapp,
          turnstileToken: token,
        }),
      });
      const json = (await res.json()) as { ok: boolean; token?: string; error?: string };
      if (json.ok && json.token) {
        router.push(`/book/manage/${json.token}`);
        return;
      }
      if (json.error === "slot_taken") setStart(null);
      setError(
        t.has(`errors.${json.error}`) ? t(`errors.${json.error}` as "errors.unknown") : t("errors.unknown"),
      );
    } catch {
      setError(t("errors.unknown"));
    } finally {
      setBusy(false);
    }
  }

  const label = (s: FlowService) => (locale === "en" && s.nameEn ? s.nameEn : s.nameAr);

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void submit();
      }}
    >
      <section className={card} aria-label={t("service")}>
        <h2 className="mb-3 flex items-center gap-2 text-[17px] font-semibold">
          <span className="num grid size-6 place-items-center rounded-full bg-surface-2 text-[13px] font-medium text-muted">
            {formatNumber(1, locale)}
          </span>
          {t("service")}
          {service && services.length > 1 && (
            <button
              type="button"
              className="ms-auto text-[15px] font-normal text-brand underline"
              onClick={() => setEditingService(!editingService)}
            >
              {t(editingService ? "doneServices" : "changeService")}
            </button>
          )}
        </h2>
        <ul className="divide-y divide-line-soft overflow-hidden rounded-control border border-line-strong">
          {services
            .filter((s) => !service || editingService || serviceIds.includes(s.id))
            .map((s) => {
              const on = serviceIds.includes(s.id);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      // The first pick closes the list; changing it afterwards keeps it open until «done».
                      if (!editingService && on) return;
                      // A bundle is booked on its own.
                      const alone = Boolean(s.bundle || bundleId);
                      if (!on && !alone && serviceIds.length >= 6) return;
                      setServiceIds(
                        on ? serviceIds.filter((id) => id !== s.id) : alone ? [s.id] : [...serviceIds, s.id],
                      );
                      setStart(null);
                    }}
                    className={`flex min-h-12 w-full items-center gap-3 border-s-4 px-3 py-2 text-start ${on ? "border-brand bg-surface-2" : "border-transparent hover:bg-surface-3"}`}
                  >
                    <span className="min-w-0 flex-1 text-[16px] font-medium">
                      {editingService && on && <span aria-hidden>✓ </span>}
                      {label(s)}
                      {s.bundle && (
                        <span className="num block text-[13px] font-normal text-muted">
                          {t("bundleSessions", { n: formatNumber(s.bundle.sessions, locale) })}
                        </span>
                      )}
                    </span>
                    <span className="num shrink-0 text-[14px] text-muted">
                      {t("minutes", { n: formatNumber(s.durationMin, locale) })}
                    </span>
                    {s.priceFils !== null && (
                      <span className="num w-16 shrink-0 text-end text-[15px]">
                        {formatMoney(s.priceFils, locale)}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
        </ul>
        {chosen.length > 1 && (
          <p className="num mt-3 flex justify-between gap-3 text-[15px] font-semibold">
            <span>{t("total", { n: formatNumber(minutes, locale) })}</span>
            {price !== null && <span>{formatMoney(price, locale)}</span>}
          </p>
        )}
      </section>

      {service && (
        <section className={card} aria-label={t("when")}>
          <h2 className="mb-3 flex items-center gap-2 text-[17px] font-semibold">
            <span className="num grid size-6 place-items-center rounded-full bg-surface-2 text-[13px] font-medium text-muted">
              {formatNumber(2, locale)}
            </span>
            {t("when")}
          </h2>
          {doctors.length > 1 && (
            <label className="mb-4 flex flex-col gap-1.5">
              <span className="text-[14px] font-medium">{t("doctor")}</span>
              <select
                value={doctorId ?? ""}
                onChange={(e) => {
                  setDoctorId(e.target.value || null);
                  setStart(null);
                }}
                className={field}
              >
                <option value="">{t("anyDoctor")}</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <SlotPicker
            key={`${serviceIds.join()}:${doctorId}`}
            serviceId={realServiceId!}
            bundleId={bundleId}
            extraServiceIds={extraServiceIds}
            practitionerId={doctorId}
            branchId={branchId}
            value={start}
            onPick={(s) => {
              setStart(s);
              setError(null);
            }}
          />
        </section>
      )}

      {!start && error && (
        <p role="alert" className="text-red-text">
          {error}
        </p>
      )}
      {service && start && (
        <section className={card} aria-label={t("you")}>
          <h2 className="mb-3 flex items-center gap-2 text-[17px] font-semibold">
            <span className="num grid size-6 place-items-center rounded-full bg-surface-2 text-[13px] font-medium text-muted">
              {formatNumber(3, locale)}
            </span>
            {t("you")}
          </h2>
          <div className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-medium">{t("name")}</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                required
                maxLength={80}
                className={field}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-medium">{t("phone")}</span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                dir="ltr"
                required
                placeholder="079 123 4567"
                className={`${field} num text-start`}
              />
            </label>
            {/* TODO(legal): final wording of the data-processing notice and where the data is stored (PLAN §11). */}
            <label className="flex items-start gap-3 text-[15px]">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-1 size-5"
              />
              <span>{t("consent")}</span>
            </label>
            <label className="flex items-start gap-3 text-[15px]">
              <input
                type="checkbox"
                checked={whatsapp}
                onChange={(e) => setWhatsapp(e.target.checked)}
                className="mt-1 size-5"
              />
              <span>{t("whatsapp")}</span>
            </label>
            <TurnstileWidget siteKey={turnstileSiteKey} onToken={onToken} />
            {error && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[15px] text-red-text">
                {error}
              </p>
            )}
            <p className="num text-[15px] text-muted">
              {branchName && branchName + " · "}
              {chosen.map(label).join(" + ")} {price !== null && formatMoney(price, locale)} ·{" "}
              {formatDate(new Date(start), locale, { weekday: true })} ·{" "}
              {formatTime(new Date(start), locale, { suffix: true })}
            </p>
            {approval && <p>{t("requestHint")}</p>}
            <button
              type="submit"
              disabled={!ready || busy}
              className="min-h-12 rounded-button bg-brand px-6 py-3 text-[17px] font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {busy ? t("booking") : t("confirm")}
            </button>
          </div>
        </section>
      )}
    </form>
  );
}
