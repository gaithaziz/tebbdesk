"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatNumber } from "@/lib/format";
import { saveBookingSettingsAction, setServiceBookableAction } from "./actions";
import type { BookingSettings } from "./settings";

const field = "rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
const card = "rounded-card border border-line bg-surface p-5";

/** Owner: turn online booking on, set its rules, choose the services and doctors, copy the public link. */
export function BookingSettingsForm({
  initial,
  services,
  practitioners,
  link,
}: {
  initial: BookingSettings;
  services: { id: string; nameAr: string; active: boolean; bookable: boolean }[];
  practitioners: { id: string; name: string }[];
  link: string;
}) {
  const t = useTranslations("Booking.settings");
  const router = useRouter();
  const locale = useLocale() as Locale;
  /** "3 hours" in the right Arabic form (one, two, few, many) with Arabic digits. */
  const unit = (kind: "hour" | "day" | "minute", n: number) => {
    const form =
      n === 1
        ? "one"
        : n === 2 && locale === "ar"
          ? "two"
          : n >= 3 && n <= 10 && locale === "ar"
            ? "few"
            : "many";
    return t(`units.${kind}.${form}`, { n: formatNumber(n, locale) });
  };
  const [configure, setConfigure] = useState(initial.enabled);
  const [s, setS] = useState(initial);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const set = <K extends keyof BookingSettings>(k: K, v: BookingSettings[K]) => {
    setSaved(false);
    setS((x) => ({ ...x, [k]: v }));
  };
  const chosen = s.practitionerIds ?? practitioners.map((p) => p.id);
  const hours = [0, 1, 2, 4, 12, 24, 48];

  if (!configure && !initial.enabled)
    return (
      <section className={card}>
        <p>{t("enabledHint")}</p>
        <button
          type="button"
          className="mt-4 min-h-11 text-brand underline"
          onClick={() => setConfigure(true)}
        >
          {t("configure")}
        </button>
      </section>
    );
  return (
    <div className="flex flex-col gap-5">
      <section className={card}>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={s.enabled}
            onChange={(e) => set("enabled", e.target.checked)}
            className="mt-1 size-5"
          />
          <span>
            <span className="block text-[16px] font-medium">{t("enabled")}</span>
            <span className="block text-[14px] text-muted">{t("enabledHint")}</span>
          </span>
        </label>
        {initial.enabled && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-control bg-surface-2 px-3 py-2 text-[14px]">
            <span className="text-muted">{t("link")}</span>
            <code dir="ltr" className="num min-w-0 flex-1 truncate">
              {link}
            </code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                } catch {
                  setError(t("error"));
                }
              }}
              className="font-medium text-brand hover:underline"
            >
              {copied ? t("copied") : t("copy")}
            </button>
          </div>
        )}
      </section>

      <section className={`${card} grid gap-4 sm:grid-cols-2`}>
        <label className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={s.requireApproval}
              onChange={(e) => set("requireApproval", e.target.checked)}
              className="mt-1 size-5"
            />
            <span>
              <span className="block text-[16px] font-medium">{t("approval")}</span>
              <span className="block text-[14px] text-muted">{t("approvalHint")}</span>
            </span>
          </span>
        </label>
        <label className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={s.showPrices}
              onChange={(e) => set("showPrices", e.target.checked)}
              className="mt-1 size-5"
            />
            <span>
              <span className="block text-[16px] font-medium">{t("showPrices")}</span>
              <span className="block text-[14px] text-muted">{t("showPricesHint")}</span>
            </span>
          </span>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[14px] font-medium">{t("notice")}</span>
          <select
            value={s.minNoticeMin}
            onChange={(e) => set("minNoticeMin", Number(e.target.value))}
            className={field}
          >
            {[...new Set([...hours.map((h) => h * 60), s.minNoticeMin])]
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? t("noNotice") : unit("hour", m / 60)}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[14px] font-medium">{t("horizon")}</span>
          <select
            value={s.horizonDays}
            onChange={(e) => set("horizonDays", Number(e.target.value))}
            className={field}
          >
            {[...new Set([7, 14, 30, 60, 90, s.horizonDays])]
              .sort((a, b) => a - b)
              .map((d) => (
                <option key={d} value={d}>
                  {unit("day", d)}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[14px] font-medium">{t("buffer")}</span>
          <select
            value={s.bufferMin}
            onChange={(e) => set("bufferMin", Number(e.target.value))}
            className={field}
          >
            {[...new Set([0, 5, 10, 15, 30, s.bufferMin])]
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? t("noBuffer") : unit("minute", m)}
                </option>
              ))}
          </select>
        </label>
      </section>

      <div className="grid items-start gap-5 md:grid-cols-2">
        <section className={card} aria-label={t("doctors")}>
          <h2 className="mb-1 text-[16px] font-semibold">{t("doctors")}</h2>
          <p className="mb-3 text-[14px] text-muted">{t("doctorsHint")}</p>
          <ul className="flex flex-col gap-2">
            {practitioners.map((p) => (
              <li key={p.id}>
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={chosen.includes(p.id)}
                    onChange={(e) => {
                      const next = e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id);
                      set("practitionerIds", next.length === practitioners.length ? null : next);
                    }}
                    className="size-5"
                  />
                  {p.name}
                </label>
              </li>
            ))}
          </ul>
        </section>

        <section className={card} aria-label={t("services")}>
          <h2 className="mb-1 text-[16px] font-semibold">{t("services")}</h2>
          <p className="mb-3 text-[14px] text-muted">{t("servicesHint")}</p>
          <ul className="flex flex-col gap-2">
            {services.map((svc) => (
              <li key={svc.id} className={svc.active ? "" : "text-muted"}>
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    defaultChecked={svc.bookable}
                    disabled={!svc.active}
                    onChange={(e) =>
                      start(async () => {
                        await setServiceBookableAction({ id: svc.id, bookable: e.target.checked });
                        router.refresh();
                      })
                    }
                    className="size-5"
                  />
                  {svc.nameAr}
                  {!svc.active && <span className="text-[13px]">· {t("inactive")}</span>}
                </label>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {error && (
        <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
          {error}
        </p>
      )}
      <div className="sticky bottom-[var(--tabbar)] md:bottom-0 -mx-4 flex items-center gap-3 border-t border-line bg-surface-3 px-4 py-3 sm:mx-0 sm:px-0">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const res = await saveBookingSettingsAction(s);
              if (res.ok) {
                setSaved(true);
                router.refresh();
              } else setError(t("error"));
            })
          }
          className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
        >
          {t("save")}
        </button>
        {saved && (
          <span role="status" className="text-[14px] text-good-text">
            {t("saved")}
          </span>
        )}
      </div>
    </div>
  );
}
