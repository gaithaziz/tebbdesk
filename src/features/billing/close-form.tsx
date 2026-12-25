"use client";

import { formatMoney, parseMoneyToFils } from "@/lib/format";
import type { Locale } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { closeCashBoxAction } from "./actions";

/** Counted cash → close the day's box (once). */
export function CloseCashBoxForm({ expectedFils }: { expectedFils: number }) {
  const t = useTranslations("Cashbox");
  const router = useRouter();
  const [counted, setCounted] = useState("");
  const locale = useLocale() as Locale;
  const amount = parseMoneyToFils(counted);
  const diff = amount === null ? null : amount - expectedFils;
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-4 min-h-11 rounded-button bg-solid px-5 font-medium text-white hover:bg-solid-hover"
      >
        {t("close")}
      </button>
    );
  return (
    <form
      className="mt-4 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirming) return setConfirming(true);
        startTransition(async () => {
          const res = await closeCashBoxAction(counted);
          if (res.ok) router.refresh();
          else setError(t(`errors.${res.error}`));
          setConfirming(false);
        });
      }}
    >
      <label className="flex max-w-xs flex-col gap-1.5">
        <span className="text-[14px] font-medium">{t("counted")}</span>
        <input
          autoFocus
          value={counted}
          onChange={(e) => {
            setCounted(e.target.value);
            setConfirming(false);
          }}
          inputMode="decimal"
          dir="ltr"
          placeholder={formatMoney(expectedFils, locale, { unit: false })}
          className="num rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand"
        />
      </label>
      <div role="status">
        {diff !== null && Number.isSafeInteger(diff) ? (
          <p className={diff ? "font-semibold text-amber-text" : "text-good-text"}>
            {diff === 0 ? (
              t("matches")
            ) : (
              <>
                {t(diff < 0 ? "short" : "excess")} · {formatMoney(Math.abs(diff), locale)}
              </>
            )}
          </p>
        ) : counted.trim() ? (
          t("errors.invalid_amount")
        ) : null}
      </div>
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      {confirming && <p className="text-[14px] text-muted">{t("confirmBody")}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={pending || !Number.isSafeInteger(diff)}
          className="min-h-11 rounded-button bg-solid px-5 font-medium text-white hover:bg-solid-hover disabled:opacity-50"
        >
          {confirming ? t("confirmClose") : t("close")}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setConfirming(false);
            setError(null);
          }}
          className="min-h-11 rounded-button px-3 text-muted hover:bg-surface-2 hover:text-ink"
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
