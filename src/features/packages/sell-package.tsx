"use client";

import { formatMoney, parseMoneyToFils, formatNumber } from "@/lib/format";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { sellPlanAction } from "./actions";

const input = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
const MAX_LINES = 12;

type Svc = { id: string; name: string; priceFils: number };
type Line = { key: number; serviceId: string; sessions: number; price: string };

/**
 * Sells a plan: one or more lines (service, sessions, price), billed now or visit by visit. One line is a plain
 * package. The price of each line starts at the service price × sessions and can be set to anything.
 */
export function SellPackage({ patientId, services }: { patientId: string; services: Svc[] }) {
  const t = useTranslations("Packages");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const fresh = (key: number): Line => ({
    key,
    serviceId: services[0].id,
    sessions: 8,
    price: String((services[0].priceFils * 8) / 1000),
  });
  const [lines, setLines] = useState<Line[]>([fresh(0)]);
  const [next, setNext] = useState(1);
  const [title, setTitle] = useState("");
  const [days, setDays] = useState("");
  const [billMode, setBillMode] = useState<"upfront" | "per_visit">("upfront");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const patch = (key: number, p: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const suggest = (key: number, serviceId: string, sessions: number) => {
    const s = services.find((x) => x.id === serviceId);
    if (s) patch(key, { serviceId, sessions, price: String((s.priceFils * sessions) / 1000) });
  };
  const sum = lines.reduce((n, l) => n + (parseMoneyToFils(l.price) ?? NaN), 0);

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 text-[14px] text-brand hover:underline"
      >
        {t("sell")}
      </button>
    );
  return (
    <form
      className="mt-3 flex flex-col gap-3 rounded-card border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await sellPlanAction({
            patientId,
            title: title.trim() || null,
            billMode,
            validDays: days ? Number(days) : null,
            lines: lines.map((l) => ({ serviceId: l.serviceId, sessions: l.sessions, price: l.price })),
          });
          if (res.ok) {
            setOpen(false);
            setLines([fresh(0)]);
            setTitle("");
            router.refresh();
          } else setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.unknown"));
        });
      }}
    >
      {lines.length > 1 && (
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("planTitle")}</span>
          <input
            value={title}
            maxLength={80}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("planTitleHint")}
            className={input}
          />
        </label>
      )}
      <ul className="flex flex-col gap-3">
        {lines.map((l, i) => (
          <li key={l.key} className="flex flex-col gap-2 rounded-control bg-surface-2 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-muted">
                {t("lineN", { n: formatNumber(i + 1, locale) })}
              </span>
              {lines.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  className="text-[13px] text-red-text-2 hover:underline"
                >
                  {t("removeLine")}
                </button>
              )}
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-[14px] font-medium">{t("service")}</span>
              <select
                value={l.serviceId}
                onChange={(e) => suggest(l.key, e.target.value, l.sessions)}
                className={input}
              >
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[14px] font-medium">{t("sessions")}</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  dir="ltr"
                  value={l.sessions}
                  onChange={(e) => suggest(l.key, l.serviceId, Number(e.target.value))}
                  className={input}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[14px] font-medium">{t("price")}</span>
                <input
                  required
                  inputMode="decimal"
                  dir="ltr"
                  value={l.price}
                  onChange={(e) => patch(l.key, { price: e.target.value })}
                  className={input}
                />
              </label>
            </div>
          </li>
        ))}
      </ul>
      {lines.length < MAX_LINES && (
        <button
          type="button"
          onClick={() => {
            setLines((ls) => [...ls, fresh(next)]);
            setNext(next + 1);
          }}
          className="self-start text-[14px] font-medium text-brand hover:underline"
        >
          {t("addLine")}
        </button>
      )}
      {Number.isSafeInteger(sum) && (
        <p className="num font-medium">
          {t("totalLabel")} · {formatMoney(sum, locale)}
          <br />
          {t("dueToday")} · {formatMoney(billMode === "upfront" ? sum : 0, locale)}
        </p>
      )}{" "}
      <fieldset className="flex flex-col gap-1.5">
        <legend className="text-[14px] font-medium">{t("billMode")}</legend>
        {(["upfront", "per_visit"] as const).map((m) => (
          <label key={m} className="flex items-start gap-2">
            <input
              type="radio"
              name="billMode"
              checked={billMode === m}
              onChange={() => setBillMode(m)}
              className="mt-1"
            />
            <span>
              <span className="block">{t(m === "upfront" ? "billNow" : "billPerVisit")}</span>
              <span className="block text-[13px] text-muted">
                {t(m === "upfront" ? "billNowHint" : "billPerVisitHint")}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1 sm:w-1/2">
        <span className="text-[14px] font-medium">{t("validDays")}</span>
        <input
          type="number"
          min={1}
          dir="ltr"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className={input}
        />
      </label>
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
        >
          {t(billMode === "upfront" ? "confirm" : "confirmPerVisit")}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
