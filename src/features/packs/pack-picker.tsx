"use client";

import { formatNumber } from "@/lib/format";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { applyPackAction } from "./actions";

export function PackPicker({
  current,
  keys,
  drafts = [],
}: {
  current: string;
  keys: string[];
  /** Packs whose services, prices and forms no clinician has reviewed yet. */
  drafts?: string[];
}) {
  const t = useTranslations("Packs");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [value, setValue] = useState(keys.includes(current) ? current : "general");
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3 p-5 sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        setMessage(null);
        start(async () => {
          const res = await applyPackAction(value);
          if (res.ok && "added" in res) {
            setMessage(
              res.added > 0 ? t("added", { n: formatNumber(res.added, locale) }) : t("nothingToAdd"),
            );
            router.refresh();
          } else setMessage(t("error"));
        });
      }}
    >
      <p className="text-[14px] text-muted">{t("hint")}</p>
      {drafts.length > 0 && (
        <p className="rounded-control border border-amber-line bg-amber-bg px-3 py-2 text-[13px] text-amber-text">
          {t("draft")}
        </p>
      )}
      <ul className="divide-y divide-line-soft rounded-card border border-line">
        {keys.map((k) => (
          <li key={k}>
            <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-surface-3 has-[:checked]:bg-surface-2">
              <input type="radio" name="pack" value={k} checked={value === k} onChange={() => setValue(k)} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t(`names.${k}`)}</span>
                <span className="block text-[13px] text-muted">{t(`descriptions.${k}`)}</span>
              </span>
              {drafts.length < keys.length && drafts.includes(k) && (
                <span className="rounded-chip bg-amber-bg px-2 py-0.5 text-[12px] font-medium text-amber-text">
                  {t("draftShort")}
                </span>
              )}
            </label>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
        >
          {t("apply")}
        </button>
        {message && (
          <span role="status" className="text-[14px] text-good-text">
            {message}
          </span>
        )}
      </div>
    </form>
  );
}
