"use client";

import { formatNumber } from "@/lib/format";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { createPrescriptionAction, voidPrescriptionAction } from "./actions";

const input = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
const blank = { drug: "", dose: "", frequency: "", duration: "", instructions: "" };

export function NewPrescription({
  patientId,
  startOpen = false,
}: {
  patientId: string;
  startOpen?: boolean;
}) {
  const t = useTranslations("Prescriptions");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [open, setOpen] = useState(startOpen);
  const [items, setItems] = useState([{ ...blank }]);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover"
      >
        {t("new")}
      </button>
    );
  const set = (i: number, k: keyof typeof blank, v: string) =>
    setItems((p) => p.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  return (
    <form
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await createPrescriptionAction({ patientId, items, note: note || null });
          if (res.ok) {
            setOpen(false);
            setItems([{ ...blank }]);
            setNote("");
            router.refresh();
          } else setError(t.has(`errors.${res.error}`) ? t(`errors.${res.error}`) : t("errors.unknown"));
        });
      }}
    >
      {items.map((it, i) => (
        <fieldset key={i} className="grid gap-2 border-b border-line-soft pb-4 last:border-0 sm:grid-cols-4">
          <legend className="sr-only">{t("item", { n: formatNumber(i + 1, locale) })}</legend>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-[14px] font-medium">{t("drug")}</span>
            <input
              required
              maxLength={120}
              value={it.drug}
              onChange={(e) => set(i, "drug", e.target.value)}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[14px] font-medium">{t("dose")}</span>
            <input
              maxLength={60}
              value={it.dose}
              onChange={(e) => set(i, "dose", e.target.value)}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[14px] font-medium">{t("frequency")}</span>
            <input
              maxLength={60}
              value={it.frequency}
              onChange={(e) => set(i, "frequency", e.target.value)}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[14px] font-medium">{t("duration")}</span>
            <input
              maxLength={60}
              value={it.duration}
              onChange={(e) => set(i, "duration", e.target.value)}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-3">
            <span className="text-[14px] font-medium">{t("instructions")}</span>
            <input
              maxLength={200}
              value={it.instructions}
              onChange={(e) => set(i, "instructions", e.target.value)}
              className={input}
            />
          </label>
          {items.length > 1 && (
            <button
              type="button"
              className="self-end text-[14px] text-red-text-2 hover:underline"
              onClick={() => setItems((p) => p.filter((_, n) => n !== i))}
            >
              {t("removeItem")}
            </button>
          )}
        </fieldset>
      ))}
      {items.length < 15 && (
        <button
          type="button"
          className="self-start text-[14px] text-brand hover:underline"
          onClick={() => setItems((p) => [...p, { ...blank }])}
        >
          {t("addItem")}
        </button>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-[14px] font-medium">{t("note")}</span>
        <input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={input} />
      </label>
      {items.some((i) => i.drug.trim()) && (
        <section className="rounded-card bg-surface-2 p-3">
          <h3 className="font-medium">{t("reviewItems")}</h3>
          <ol className="list-inside list-decimal wrap-anywhere">
            {items.map((item, i) => (
              <li key={i}>
                {[item.drug, item.dose, item.frequency, item.duration, item.instructions]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ol>
        </section>
      )}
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

export function VoidButton({ id }: { id: string }) {
  const t = useTranslations("Prescriptions");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[14px] text-red-text-2 hover:underline print:hidden"
      >
        {t("void")}
      </button>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2 print:hidden"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await voidPrescriptionAction({ id, reason });
          if (res.ok) router.refresh();
          else setError(t("errors.reason_required"));
        });
      }}
    >
      <input
        required
        maxLength={200}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t("voidReason")}
        aria-label={t("voidReason")}
        className={`${input} max-w-xs`}
      />
      <button
        type="submit"
        disabled={pending}
        className="rounded-button bg-red-fill px-3 py-2 text-[14px] font-medium text-white disabled:opacity-50"
      >
        {t("confirmVoid")}
      </button>
      {error && (
        <span role="alert" className="text-[13px] text-red-text-2">
          {error}
        </span>
      )}
    </form>
  );
}
