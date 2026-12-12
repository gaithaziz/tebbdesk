"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { reopenCashBoxAction } from "./actions";

/** Owner only: open today's closed box again, with a reason (audited). */
export function ReopenCashBoxForm() {
  const t = useTranslations("Cashbox");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const secondary = "rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2";
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className={`mt-4 ${secondary}`}>
        {t("reopen")}
      </button>
    );
  return (
    <form
      className="mt-4 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await reopenCashBoxAction(reason);
          if (res.ok) router.refresh();
          else setError(t(`errors.${res.error}`));
        });
      }}
    >
      <p className="text-[14px] text-muted">{t("reopenBody")}</p>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium">{t("reopenReason")}</span>
        <input
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={200}
          className="rounded-button border border-line-strong px-3 py-2.5 focus:border-brand"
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
          disabled={pending || !reason.trim()}
          className="rounded-button bg-solid px-4 py-2 font-medium text-white disabled:opacity-50"
        >
          {t("reopen")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={secondary}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
