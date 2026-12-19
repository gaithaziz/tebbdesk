"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { formatMoney } from "@/lib/format";

export type ServiceChoice = { id: string; nameAr: string; nameEn: string | null; priceFils: number };

/** «+ خدمة»: tick what else was done today, then add them all to the bill at once. */
export function AddServices({
  services,
  pending,
  onAdd,
}: {
  services: ServiceChoice[];
  pending: boolean;
  onAdd: (ids: string[]) => Promise<boolean>;
}) {
  const t = useTranslations("Billing");
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const total = services.filter((s) => ids.includes(s.id)).reduce((sum, s) => sum + s.priceFils, 0);
  const close = () => {
    setOpen(false);
    setIds([]);
  };
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 self-start text-[15px] font-medium text-brand hover:underline"
      >
        + {t("addService")}
      </button>
    );
  return (
    <fieldset className="flex flex-col gap-2 rounded-card border border-line p-3">
      <legend className="px-1 text-[13px] text-muted">{t("addServiceLabel")}</legend>
      <ul className="max-h-48 overflow-y-auto">
        {services.map((s) => (
          <li key={s.id}>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="size-4"
                checked={ids.includes(s.id)}
                onChange={(e) => setIds(e.target.checked ? [...ids, s.id] : ids.filter((id) => id !== s.id))}
              />
              <span className="flex-1">{locale === "en" && s.nameEn ? s.nameEn : s.nameAr}</span>
              <span className="num text-muted">{formatMoney(s.priceFils, locale)}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={ids.length === 0 || pending}
          onClick={async () => {
            if (await onAdd(ids)) close();
          }}
          className="rounded-button bg-solid px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50"
        >
          {t("addServiceConfirm")}
          {total > 0 && <span className="num"> · {formatMoney(total, locale)}</span>}
        </button>
        <button
          type="button"
          onClick={close}
          className="rounded-button px-3 py-2 text-[14px] text-muted hover:bg-surface-2"
        >
          {t("cancel")}
        </button>
      </div>
    </fieldset>
  );
}
