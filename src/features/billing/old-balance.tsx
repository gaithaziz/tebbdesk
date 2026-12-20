"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { addOldBalanceAction } from "./actions";

/** «رصيد سابق»: adds a debt from before to the patient's bill, to be collected like any other. */
export function OldBalance({ patientId }: { patientId: string }) {
  const t = useTranslations("OldBalance");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-[14px] text-brand hover:underline">
        {t("add")}
      </button>
    );
  return (
    <form
      className="flex flex-col gap-2 rounded-card border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await addOldBalanceAction({ patientId, amount });
          if (res.ok) {
            setOpen(false);
            setAmount("");
            router.refresh();
          } else setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.unknown"));
        });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-[14px] font-medium">{t("amount")}</span>
        <input
          required
          autoFocus
          inputMode="decimal"
          dir="ltr"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand"
        />
      </label>
      <p className="text-[13px] text-muted">{t("hint")}</p>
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
          {t("save")}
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
