"use client";

import { DateInput } from "@/components/ui/date-input";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { EXPENSE_CATEGORIES, type DebtDirection } from "@/server/db/schema/billing";
import { addDebtAction, cancelDebtAction, payDebtAction, voidDebtPaymentAction } from "./debt-actions";

const field = "rounded-button border border-line-strong px-3 py-2.5 focus:border-brand";

type Failure = { ok: false; error: string };
type Result = { ok: true } | Failure;

/** Shows a known error message, or the generic one. */
function useFail() {
  const t = useTranslations("Finance.otherDebts");
  return (code: string) =>
    t.has(`errors.${code}`) ? t(`errors.${code}` as "errors.unknown") : t("errors.unknown");
}

/** Add a debt: who, how much, when it's due; for one the clinic owes, the expense category its payments go under. */
export function AddDebtForm({ direction }: { direction: DebtDirection }) {
  const t = useTranslations("Finance.otherDebts");
  const te = useTranslations("Finance.expenses");
  const fail = useFail();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [party, setParty] = useState("");
  const [category, setCategory] = useState<(typeof EXPENSE_CATEGORIES)[number]>("lab");
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[15px] font-medium text-brand hover:underline"
      >
        {t(`add.${direction}`)}
      </button>
    );
  return (
    <form
      className="grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res: Result = await addDebtAction({
            direction,
            party: party.trim(),
            category: direction === "payable" ? category : null,
            amount,
            dueDate: dueDate || null,
            note: note.trim() || null,
          });
          if (res.ok) {
            setOpen(false);
            setParty("");
            setAmount("");
            setDueDate("");
            setNote("");
            router.refresh();
          } else setError(fail(res.error));
        });
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium">{t(`party.${direction}`)}</span>
        <input
          value={party}
          onChange={(e) => setParty(e.target.value)}
          maxLength={120}
          required
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium">{te("amount")}</span>
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          dir="ltr"
          required
          className={`num text-start ${field}`}
        />
      </label>
      {direction === "payable" && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[14px] font-medium">{te("category")}</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as typeof category)}
            className={field}
          >
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {te(`categories.${c}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-medium">{t("dueDate")}</span>
        <DateInput
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          dir="ltr"
          className={`num text-start ${field}`}
        />
      </label>
      <label className="flex flex-col gap-1.5 sm:col-span-2">
        <span className="text-[14px] font-medium">{te("note")}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={field} />
      </label>
      {direction === "payable" && <p className="text-[13px] text-muted sm:col-span-2">{t("payableHint")}</p>}
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2 sm:col-span-2">
          {error}
        </p>
      )}
      <div className="flex gap-3 sm:col-span-2">
        <button
          type="submit"
          disabled={pending || !party.trim() || !amount.trim()}
          className="rounded-button bg-brand px-5 py-2 font-medium text-white disabled:opacity-50"
        >
          {te("save")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 text-muted hover:underline">
          {te("cancel")}
        </button>
      </div>
    </form>
  );
}

/** Record a payment (or money received) against a debt; the amount starts at what's left. */
export function PayDebtForm({
  debtId,
  direction,
  remaining,
  today,
}: {
  debtId: string;
  direction: DebtDirection;
  /** What's left, as a JD string for the input ("120.500"). */
  remaining: string;
  today: string;
}) {
  const t = useTranslations("Finance.otherDebts");
  const fail = useFail();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(remaining);
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open)
    return (
      <button
        type="button"
        onClick={() => {
          setAmount(remaining);
          setOpen(true);
        }}
        className="text-[14px] font-medium text-brand hover:underline"
      >
        {t(`pay.${direction}`)}
      </button>
    );
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res: Result = await payDebtAction({ debtId, amount, date });
          if (res.ok) {
            setOpen(false);
            router.refresh();
          } else setError(fail(res.error));
        });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-[13px] text-muted">{t("payAmount")}</span>
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          dir="ltr"
          required
          className="num w-32 rounded-button border border-line-strong px-2 py-1.5 text-start"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[13px] text-muted">{t("payDate")}</span>
        <DateInput
          value={date}
          max={today}
          onChange={(e) => setDate(e.target.value)}
          required
          dir="ltr"
          className="num rounded-button border border-line-strong px-2 py-1.5 text-start"
        />
      </label>
      <button
        type="submit"
        disabled={pending || !amount.trim()}
        className="rounded-button bg-brand px-4 py-1.5 font-medium text-white disabled:opacity-50"
      >
        {t("payConfirm")}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="px-2 py-1.5 text-muted hover:underline">
        {t("close")}
      </button>
      {error && (
        <span role="alert" className="w-full text-[13px] text-red-text-2">
          {error}
        </span>
      )}
    </form>
  );
}

/** Cancel a debt, or void one payment, with a reason. Nothing is deleted. */
export function ReasonAction({ id, kind }: { id: string; kind: "cancelDebt" | "voidPayment" }) {
  const t = useTranslations("Finance.otherDebts");
  const fail = useFail();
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
        {t(`${kind}.button`)}
      </button>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const act = kind === "cancelDebt" ? cancelDebtAction : voidDebtPaymentAction;
          const res: Result = await act({ id, reason });
          if (res.ok) router.refresh();
          else setError(fail(res.error));
        });
      }}
    >
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={200}
        aria-label={t("reason")}
        placeholder={t("reason")}
        className="rounded-button border border-line-strong px-2 py-1 text-[14px]"
      />
      <button
        type="submit"
        disabled={pending || !reason.trim()}
        className="text-[13px] text-red-text-2 disabled:opacity-50"
      >
        {t(`${kind}.confirm`)}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="text-[13px] text-muted hover:underline">
        {t("close")}
      </button>
      {error && (
        <span role="alert" className="text-[13px] text-red-text-2">
          {error}
        </span>
      )}
    </form>
  );
}
