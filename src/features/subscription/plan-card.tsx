"use client";

import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { formatMoney, formatNumber } from "@/lib/format";
import type { Plan } from "@/server/db/schema";
import { FEATURES, FEATURE_LIVE, PLANS } from "./catalog";

/** One plan, as the owner and the platform see it: price, limits and features (src/features/subscription/catalog.ts). */
export function PlanCard({
  plan,
  current = false,
  compact = false,
}: {
  plan: Plan;
  current?: boolean;
  compact?: boolean;
}) {
  const t = useTranslations("Plans");
  const locale = useLocale() as Locale;
  const p = PLANS[plan];
  const n = (x: number) => formatNumber(x, locale);
  const extra = (fils: number) => t("extraEach", { amount: formatMoney(fils, locale) });
  return (
    <div className="flex h-full flex-col gap-4">
      <div>
        <p className="flex items-center gap-2 text-[17px] font-semibold">
          {t(`names.${plan}`)}
          {current && (
            <span className="rounded-chip bg-surface-2 px-2 py-0.5 text-[12px] font-medium text-ink-2">
              {t("current")}
            </span>
          )}
        </p>
        <p className="mt-1 text-[15px]">
          {p.monthlyFils === null || p.yearlyFils === null ? (
            <span className="text-muted">{t("quote")}</span>
          ) : (
            <>
              <span className="num text-[22px] font-semibold">{formatMoney(p.monthlyFils, locale)}</span>
              <span className="text-muted"> {t("perMonth")}</span>
              <span className="block text-[13px] text-muted">
                {t("perYear", { amount: formatMoney(p.yearlyFils, locale) })}
              </span>
            </>
          )}
        </p>
      </div>
      {!compact && (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[14px]">
            <dt className="text-muted">{t("practitioners")}</dt>
            <dd>
              {p.practitioners === null ? t("byContract") : n(p.practitioners)}
              {p.practitioners !== null && (
                <span className="block text-[13px] text-muted">{extra(p.extraPractitionerFils)}</span>
              )}
            </dd>
            <dt className="text-muted">{t("branches")}</dt>
            <dd>
              {p.branches === null ? t("byContract") : n(p.branches)}
              {p.branches !== null && p.extraBranchFils !== null && (
                <span className="block text-[13px] text-muted">{extra(p.extraBranchFils)}</span>
              )}
            </dd>
            <dt className="text-muted">{t("storage")}</dt>
            <dd>{p.storageGb === null ? t("byContract") : t("gb", { n: n(p.storageGb) })}</dd>
          </dl>
          <ul className="flex flex-col gap-1.5 border-t border-line-soft pt-3 text-[14px]">
            {FEATURES.map((f) => {
              const on = p.features.includes(f);
              return (
                <li key={f} className={`flex items-start gap-2 ${on ? "" : "text-muted"}`}>
                  <span
                    aria-hidden
                    className={`mt-px w-4 shrink-0 text-center ${on ? "text-good-text" : ""}`}
                  >
                    {on ? "✓" : "–"}
                  </span>
                  <span>
                    {t(`features.${f}`)}
                    {on && !FEATURE_LIVE[f] && (
                      <span className="ms-2 rounded-chip bg-surface-2 px-1.5 py-0.5 text-[12px] text-muted">
                        {t("soon")}
                      </span>
                    )}
                    <span className="sr-only"> {on ? t("included") : t("notIncluded")}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
