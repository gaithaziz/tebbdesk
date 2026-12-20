"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatMoney, formatNumber } from "@/lib/format";
import { billBundleAction, endPlanAction, endQuoteAction } from "./actions";
import type { EndQuote } from "./service";

const primary =
  "rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50";
const plain = "rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2";
const input = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";

/** A booked bundle that hasn't started: put it on the bill now, so it can be collected before the first visit. */
export function BillBundle({ patientId, bundleId }: { patientId: string; bundleId: string }) {
  const t = useTranslations("Bundles");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await billBundleAction({ patientId, bundleId });
            setFailed(!res.ok);
            router.refresh();
          })
        }
        className="rounded-button border border-line-strong px-3 py-1.5 text-[14px] font-medium hover:bg-surface-2 disabled:opacity-50"
      >
        {t("bill")}
      </button>
      {failed && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {t("errors.unknown")}
        </p>
      )}
    </>
  );
}

/** «إنهاء الباقة»: cancels the sessions left, hands back what staff type, and drops what is no longer owed. */
export function EndPlan({ packageId }: { packageId: string }) {
  const t = useTranslations("Bundles");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [quote, setQuote] = useState<EndQuote | null>(null);
  const [refund, setRefund] = useState("");
  const [waive, setWaive] = useState("");
  const [method, setMethod] = useState<"cash" | "card" | "cliq">("cash");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const m = (n: number) => formatMoney(n, locale);
  const fail = (code: string) =>
    setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.unknown"));

  if (!quote)
    return (
      <>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const res = await endQuoteAction(packageId);
              if (res.ok && "quote" in res) {
                setQuote(res.quote);
                setRefund("");
                setWaive(res.quote.owedFils ? String(res.quote.owedFils / 1000) : "");
              } else fail("unknown");
            })
          }
          className="mt-1.5 text-[14px] text-red-text-2 hover:underline"
        >
          {t("end")}
        </button>
        {error && (
          <p role="alert" className="text-[14px] text-red-text-2">
            {error}
          </p>
        )}
      </>
    );
  return (
    <form
      className="mt-2 flex flex-col gap-3 rounded-card border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await endPlanAction({ packageId, refund, waive, method });
          if (res.ok) {
            setQuote(null);
            router.refresh();
          } else fail(res.error);
        });
      }}
    >
      <p className="font-medium">{t("end")}</p>
      <p className="num text-[14px] text-muted">
        {t("summary", {
          used: formatNumber(quote.used, locale),
          total: formatNumber(quote.total, locale),
          price: m(quote.priceFils),
        })}
      </p>
      <label className="flex flex-col gap-1">
        <span className="text-[14px] font-medium">{t("refund")}</span>
        <input
          inputMode="decimal"
          dir="ltr"
          value={refund}
          onChange={(e) => setRefund(e.target.value)}
          className={input}
        />
        <span className="num text-[13px] text-muted">
          {t("refundMax", { amount: m(quote.maxRefundFils) })}
        </span>
      </label>
      {refund.trim() !== "" && (
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("method")}</span>
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as typeof method)}
            className={input}
          >
            {(["cash", "card", "cliq"] as const).map((k) => (
              <option key={k} value={k}>
                {t(`methods.${k}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      {quote.owedFils > 0 && (
        <label className="flex flex-col gap-1">
          <span className="text-[14px] font-medium">{t("waive")}</span>
          <input
            inputMode="decimal"
            dir="ltr"
            value={waive}
            onChange={(e) => setWaive(e.target.value)}
            className={input}
          />
          <span className="num text-[13px] text-muted">{t("owed", { amount: m(quote.owedFils) })}</span>
        </label>
      )}
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={primary}>
          {t("confirm")}
        </button>
        <button type="button" onClick={() => setQuote(null)} className={plain}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
