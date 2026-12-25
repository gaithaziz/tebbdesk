"use client";

import { DateInput } from "@/components/ui/date-input";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { parseMoneyToFils } from "@/lib/format";
import { EXPENSE_CATEGORIES } from "@/server/db/schema/billing";
import {
  addExpenseAction,
  confirmReceiptAction,
  receiptUrlAction,
  requestReceiptAction,
  voidExpenseAction,
} from "./actions";

const field = "rounded-button border border-line-strong px-3 py-2.5 focus:border-brand";

/** Jordan's general sales tax rate, for the quick-fill button. */
const SALES_TAX_PCT = 16;

/** The tax inside a tax-inclusive amount, as a JD string for the input ("6.897"), or "" when the amount is invalid. */
function includedTax(amount: string): string {
  const fils = parseMoneyToFils(amount);
  if (fils === null) return "";
  return (Math.round((fils * SALES_TAX_PCT) / (100 + SALES_TAX_PCT)) / 1000).toFixed(3);
}

/** Record money spent: category, amount, optional sales tax included in it, day, optional note. */
export function ExpenseForm({ today }: { today: string }) {
  const t = useTranslations("Finance.expenses");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<(typeof EXPENSE_CATEGORIES)[number]>("rent");
  const [amount, setAmount] = useState("");
  const [tax, setTax] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [fromCash, setFromCash] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover"
      >
        {t("add")}
      </button>
    );
  return (
    <form
      className="grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await addExpenseAction({
            category,
            amount,
            tax,
            date,
            note: note.trim() || null,
            fromCash,
          });
          if (res.ok) {
            setOpen(false);
            setAmount("");
            setTax("");
            setNote("");
            setFromCash(false);
            router.refresh();
          } else setError(t(`errors.${res.error}`));
        });
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium">{t("category")}</span>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as typeof category)}
          className={field}
        >
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`categories.${c}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium">{t("amount")}</span>
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          dir="ltr"
          required
          className={`num text-start ${field}`}
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="expense-tax" className="text-[14px] font-medium">
          {t("tax")}
        </label>
        <div className="flex gap-2">
          <input
            id="expense-tax"
            value={tax}
            onChange={(e) => setTax(e.target.value)}
            inputMode="decimal"
            dir="ltr"
            placeholder="0"
            aria-describedby="expense-tax-hint"
            className={`num min-w-0 flex-1 text-start ${field}`}
          />
          <button
            type="button"
            onClick={() => setTax(includedTax(amount))}
            disabled={parseMoneyToFils(amount) === null}
            className="rounded-button border border-line-strong px-3 text-[14px] hover:bg-surface-2 disabled:opacity-50"
          >
            {t("taxQuick", { pct: SALES_TAX_PCT })}
          </button>
        </div>
        <span id="expense-tax-hint" className="text-[13px] text-muted">
          {t("taxHint")}
        </span>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium">{t("date")}</span>
        <DateInput
          value={date}
          max={today}
          onChange={(e) => setDate(e.target.value)}
          required
          dir="ltr"
          className={`num text-start ${field}`}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium">{t("note")}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={field} />
      </label>
      <label className="flex items-start gap-2 sm:col-span-2">
        <input
          type="checkbox"
          checked={fromCash}
          onChange={(e) => setFromCash(e.target.checked)}
          className="mt-1"
        />
        <span>
          <span className="block text-[15px]">{t("fromCash")}</span>
          <span className="block text-[13px] text-muted">{t("fromCashHint")}</span>
        </span>
      </label>
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2 sm:col-span-2">
          {error}
        </p>
      )}
      <div className="flex gap-3 sm:col-span-2">
        <button
          type="submit"
          disabled={pending || amount.trim() === ""}
          className="rounded-button bg-brand px-5 py-2 font-medium text-white disabled:opacity-50"
        >
          {t("save")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 text-muted hover:underline">
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

/** Void one expense with a reason (it stays in the book, out of the totals). */
export function VoidExpenseButton({ id }: { id: string }) {
  const t = useTranslations("Finance.expenses");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[13px] text-red-text-2 hover:underline"
      >
        {t("void")}
      </button>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await voidExpenseAction({ id, reason });
          if (res.ok) router.refresh();
          else setError(t(`errors.${res.error}`));
        });
      }}
    >
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={200}
        aria-label={t("voidReason")}
        placeholder={t("voidReason")}
        className="rounded-button border border-line-strong px-2 py-1 text-[14px]"
      />
      <button
        type="submit"
        disabled={pending || !reason.trim()}
        className="text-[13px] text-red-text-2 disabled:opacity-50"
      >
        {t("voidConfirm")}
      </button>
      {error && (
        <span role="alert" className="text-[13px] text-red-text-2">
          {error}
        </span>
      )}
    </form>
  );
}

/** Attach a photo or PDF of the receipt, or open the one already attached. */
export function ReceiptControl({
  expenseId,
  receiptFileId,
}: {
  expenseId: string;
  receiptFileId: string | null;
}) {
  const t = useTranslations("Finance.expenses");
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fail = (code: string) =>
    setError(t.has(`errors.${code}`) ? t(`errors.${code}` as "errors.unknown") : t("errors.unknown"));

  async function onPick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const req = await requestReceiptAction({
        expenseId,
        mime: file.type,
        sizeBytes: file.size,
        originalName: file.name,
      });
      if (!req.ok || !("uploadUrl" in req)) return fail(req.ok ? "unknown" : req.error);
      const put = await fetch(req.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type },
      });
      if (!put.ok) return fail("unknown");
      const done = await confirmReceiptAction(req.fileId);
      if (!done.ok) return fail(done.error);
      router.refresh();
    } catch {
      fail("unknown");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      {receiptFileId ? (
        <button
          type="button"
          className="text-[13px] text-brand hover:underline"
          onClick={async () => {
            setError(null);
            const res = await receiptUrlAction(receiptFileId);
            if (res.ok && "url" in res) window.open(res.url, "_blank", "noopener,noreferrer");
            else fail(res.ok ? "unknown" : res.error);
          }}
        >
          {t("viewReceipt")}
        </button>
      ) : (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            className="text-[13px] text-brand hover:underline disabled:opacity-50"
          >
            {busy ? t("uploading") : t("attachReceipt")}
          </button>
          <input
            ref={input}
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => onPick(e.target.files?.[0])}
          />
        </>
      )}
      {error && (
        <span role="alert" className="text-[13px] text-red-text-2">
          {error}
        </span>
      )}
    </span>
  );
}
