"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { formatFileNo, formatMoney } from "@/lib/format";
import { useLocale } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { voidInvoiceAction } from "./actions";

/** Owner only: void an open invoice with a reason (audited). Two steps so it can't happen by accident. */
export function VoidInvoiceButton({
  id,
  number,
  outstandingFils,
}: {
  id: string;
  number: number;
  outstandingFils: number;
}) {
  const t = useTranslations("Billing.void");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[14px] text-muted hover:text-red-text-2 hover:underline"
      >
        {t("start", { n: formatFileNo(number, locale) })}
      </button>
    );
  }
  return (
    <form
      className="mt-2 flex flex-col gap-2 rounded-card border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await voidInvoiceAction({ id, reason });
          if (res.ok) router.refresh();
          else setError(t(`errors.${res.error}`));
        });
      }}
    >
      <p className="text-[14px] font-medium">
        {t("title", { n: formatFileNo(number, locale), amount: formatMoney(outstandingFils, locale) })}
      </p>
      <p className="text-[13px] text-muted">{t("body")}</p>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={200}
        aria-label={t("reason")}
        placeholder={t("reason")}
        className="rounded-button border border-line-strong px-3 py-2 focus:border-brand"
      />
      {error && (
        <p role="alert" className="text-[13px] text-red-text-2">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending || !reason.trim()}
          className="rounded-button bg-red-fill px-3 py-2 text-[14px] font-medium text-white disabled:opacity-50"
        >
          {t("confirm")}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-button border border-line-strong px-3 py-2 text-[14px] font-medium hover:bg-surface-2"
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
