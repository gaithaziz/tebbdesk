"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatMoney, parseMoneyToFils, toAsciiDigits } from "@/lib/format";
import { addVisitServiceAction, collectPaymentAction, getCollectionAction } from "./actions";
import { changeDue, discountFor, visitLines } from "./money";
import type { getCollection } from "./service";

type Data = NonNullable<Awaited<ReturnType<typeof getCollection>>>;
const METHODS = ["cash", "card", "cliq", "insurance"] as const;
const field = "rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand";
const filsToInput = (fils: number) => (fils / 1000).toString();
const segment = "grid gap-1 rounded-control bg-surface-2 p-0.5 text-[14px]";
const segBtn = (on: boolean) =>
  `rounded-chip px-2 py-2 ${on ? "bg-surface font-medium ring-1 ring-line-strong" : "text-muted hover:text-ink"}`;

/**
 * Collect payment (docs/DESIGN.md › PaymentDialog): what is being paid (this visit or everything owed) → optional
 * discount (an amount or a percentage, within the member's limit) → total → method → amount paid now, cash handed
 * over and change → what the patient will still owe, with "forgive the rest" when the member's discount limit covers
 * it (owner and accountant always). The server re-checks every limit.
 */
export function CollectDialog({
  patientId,
  triggerClassName,
  label,
}: {
  patientId: string;
  triggerClassName: string;
  label?: string;
}) {
  const t = useTranslations("Billing");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [includePrevious, setIncludePrevious] = useState(false);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountValue, setDiscountValue] = useState("");
  const [unit, setUnit] = useState<"jd" | "pct">("jd");
  const [forgive, setForgive] = useState(false);
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<(typeof METHODS)[number]>("cash");
  const [amount, setAmount] = useState<string | null>(null); // null = follow the amount due
  const [received, setReceived] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [adding, setAdding] = useState(false);
  const [addId, setAddId] = useState("");

  function reset() {
    setError(null);
    setIncludePrevious(false);
    setDiscountOpen(false);
    setDiscountValue("");
    setUnit("jd");
    setForgive(false);
    setReason("");
    setMethod("cash");
    setAmount(null);
    setReceived("");
    setAdding(false);
    setAddId("");
  }

  function load() {
    return getCollectionAction(patientId).then((res) => {
      if (res.ok && "data" in res) setData(res.data);
      else setLoadError(t(`errors.${res.ok ? "unknown" : res.error}`));
    });
  }

  function open() {
    setData(null);
    setLoadError(null);
    reset();
    dialog.current?.showModal();
    load();
  }

  function addService() {
    if (!addId) return;
    setError(null);
    startTransition(async () => {
      const res = await addVisitServiceAction({ patientId, serviceId: addId });
      if (!res.ok) {
        setError(t(`errors.${res.error}`));
        return;
      }
      setAdding(false);
      setAddId("");
      setAmount(null);
      setForgive(false);
      await load();
      router.refresh();
    });
  }

  const m = (n: number) => formatMoney(n, locale);
  const hasPrevious = data ? data.previousOutstandingFils > 0 : false;
  const owed = data?.totalOutstandingFils ?? 0;
  const basis = data ? (includePrevious ? owed : data.visitShareFils) : 0;
  const maxPct = data?.maxDiscountPct ?? 0;
  const maxDiscount = discountFor(basis, maxPct);

  // The discount typed in the discount row, in fils.
  const typed = discountValue.trim();
  const pctNum = /^\d{1,3}$/.test(toAsciiDigits(typed)) ? Number(toAsciiDigits(typed)) : null;
  const typedDiscount =
    !discountOpen || typed === ""
      ? 0
      : unit === "pct"
        ? pctNum !== null && pctNum <= 100
          ? discountFor(basis, pctNum)
          : null
        : parseMoneyToFils(typed);
  const typedProblem =
    typedDiscount === null
      ? "invalid_discount"
      : typedDiscount > basis
        ? "discount_over_due"
        : typedDiscount > maxDiscount
          ? "discount_over_limit"
          : null;
  // A refused discount doesn't change the total.
  const manualDiscount = typedProblem ? 0 : (typedDiscount ?? 0);
  const dueBeforeForgive = basis - manualDiscount;
  const amountFils = amount === null ? dueBeforeForgive : parseMoneyToFils(amount);

  // "Forgive the rest": the unpaid part of what is being collected becomes the discount.
  const shortBy = amountFils !== null ? basis - amountFils : 0;
  const canForgive = maxPct > 0 && amountFils !== null && shortBy > 0 && shortBy <= maxDiscount;
  const forgiving = forgive && canForgive;
  const discount = forgiving ? shortBy : manualDiscount;
  const due = basis - discount;
  const discountProblem = forgiving ? null : typedProblem;
  const amountProblem =
    amountFils === null || amountFils > owed - discount || (amountFils === 0 && discount === 0)
      ? "invalid_amount"
      : null;
  const needsReason = discount > 0 && reason.trim() === "";
  const valid = data?.current && !discountProblem && !amountProblem && !needsReason;
  const leftAfter = amountFils !== null ? Math.max(0, owed - discount - amountFils) : owed;
  const receivedFils = method === "cash" ? parseMoneyToFils(received) : null;

  function submit() {
    if (!data || !valid || amountFils === null) return;
    setError(null);
    startTransition(async () => {
      const res = await collectPaymentAction({
        patientId,
        includePrevious,
        discountFils: discount,
        discountReason: discount > 0 ? reason : null,
        method,
        amount: filsToInput(amountFils),
      });
      if (!res.ok) {
        setError(t(`errors.${res.error}`));
        return;
      }
      dialog.current?.close();
      // The receipt page is the confirmation: print it, send it on WhatsApp, or tap "done". Nothing paid: no receipt.
      if ("receiptPaymentId" in res && res.receiptPaymentId) router.push(`/receipts/${res.receiptPaymentId}`);
      else router.refresh();
    });
  }

  const lines = data?.current ? visitLines(data.current.items) : [];
  const visitPrice = lines.reduce((sum, l) => sum + l.qty * l.unitPriceFils, 0);
  const canAdd = Boolean(data?.visit && data.services.length > 0);
  const addPanel = canAdd && data && (
    <div className="flex flex-col gap-2">
      {!adding ? (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="self-start text-[14px] font-medium text-brand hover:underline"
        >
          + {t("addService")}
        </button>
      ) : (
        <div className="flex flex-col gap-2 rounded-card border border-line p-3">
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-muted">{t("addServiceLabel")}</span>
            <select value={addId} onChange={(e) => setAddId(e.target.value)} autoFocus className={field}>
              <option value="">{t("chooseService")}</option>
              {data.services.map((s) => (
                <option key={s.id} value={s.id}>
                  {(locale === "en" && s.nameEn ? s.nameEn : s.nameAr) + " · " + m(s.priceFils)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!addId || pending}
              onClick={addService}
              className="rounded-button bg-solid px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50"
            >
              {t("addServiceConfirm")}
            </button>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setAddId("");
              }}
              className="rounded-button px-3 py-2 text-[14px] text-muted hover:bg-surface-2"
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <button type="button" onClick={open} className={triggerClassName}>
        {label ?? t("collect")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="collect-title"
        className="m-auto w-full max-w-md max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none rounded-dialog border border-line bg-surface p-0 shadow-[0_24px_60px_rgba(0,0,0,.18)] backdrop:bg-black/30"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex max-h-[90vh] flex-col"
        >
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <div>
              <h2 id="collect-title" className="text-[18px] font-semibold">
                {t("title")}
              </h2>
              {data && (
                <p className="text-[14px] text-muted">
                  {locale === "en" && data.patient.nameEn ? data.patient.nameEn : data.patient.nameAr}
                </p>
              )}
            </div>
            <button
              type="button"
              aria-label={t("close")}
              onClick={() => dialog.current?.close()}
              className="rounded-control px-2 py-1 text-muted hover:bg-surface-2"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-4 overflow-y-auto px-6 py-5">
            {loadError && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
                {loadError}
              </p>
            )}
            {!data && !loadError && <p className="text-muted">{t("loading")}</p>}
            {data && !data.current && <p className="text-muted">{t("nothingOwed")}</p>}
            {data && !data.current && addPanel}

            {data?.current && (
              <>
                {hasPrevious && (
                  <div role="group" aria-label={t("whatTitle")} className={`${segment} grid-cols-2`}>
                    {[false, true].map((all) => (
                      <button
                        key={String(all)}
                        type="button"
                        aria-pressed={includePrevious === all}
                        onClick={() => {
                          setIncludePrevious(all);
                          setAmount(null);
                          setForgive(false);
                        }}
                        className={`${segBtn(includePrevious === all)} flex flex-col items-center leading-tight`}
                      >
                        <span>{t(all ? "scope.all" : "scope.visit")}</span>
                        <span className="num text-[13px]">{m(all ? owed : data.visitShareFils)}</span>
                      </button>
                    ))}
                  </div>
                )}

                <ul className="divide-y divide-line-soft rounded-card border border-line text-[15px]">
                  {data.visitShareFils < visitPrice ? (
                    <li className="flex items-start justify-between gap-3 px-3 py-2">
                      <span className="min-w-0">
                        <span className="block">{lines.map((l) => l.description).join(" + ")}</span>
                        <span className="num block text-[13px] text-muted">
                          {t("partPaid", { price: m(visitPrice) })}
                        </span>
                      </span>
                      <span className="num">{m(data.visitShareFils)}</span>
                    </li>
                  ) : (
                    lines.map((l, i) => (
                      <li key={i} className="flex items-start justify-between gap-3 px-3 py-2">
                        <span className="min-w-0">{l.description}</span>
                        <span className="num">{m(l.qty * l.unitPriceFils)}</span>
                      </li>
                    ))
                  )}
                  {includePrevious && (
                    <li className="flex justify-between px-3 py-2">
                      <span>{t("previousBalance")}</span>
                      <span className="num">{m(data.previousOutstandingFils)}</span>
                    </li>
                  )}
                  {discount > 0 && (
                    <li className="flex justify-between px-3 py-2 text-good-text">
                      <span>{t(forgiving ? "forgiven" : "discount")}</span>
                      <span className="num">−{m(discount)}</span>
                    </li>
                  )}
                  <li className="flex items-baseline justify-between bg-surface-3 px-3 py-2.5">
                    <span className="font-medium">{t("total")}</span>
                    <span className="num text-[22px] font-bold">{m(due)}</span>
                  </li>
                </ul>

                {addPanel}

                {maxPct > 0 && !discountOpen && !forgiving && (
                  <button
                    type="button"
                    onClick={() => setDiscountOpen(true)}
                    className="self-start text-[14px] font-medium text-brand hover:underline"
                  >
                    + {t("addDiscount")}
                  </button>
                )}
                {maxPct > 0 && discountOpen && !forgiving && (
                  <div className="flex flex-col gap-2 rounded-card border border-line p-3">
                    <div className="flex items-end gap-2">
                      <label className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="text-[13px] text-muted">
                          {t("discount")}
                          {maxPct < 100 && (
                            <> · {t("discountLimit", { max: maxPct, amount: m(maxDiscount) })}</>
                          )}
                        </span>
                        <input
                          value={discountValue}
                          onChange={(e) => {
                            setDiscountValue(e.target.value);
                            setAmount(null);
                          }}
                          inputMode="decimal"
                          dir="ltr"
                          placeholder="0"
                          autoFocus
                          className={`${field} num`}
                        />
                      </label>
                      <div role="group" aria-label={t("discountUnit")} className={`${segment} grid-cols-2`}>
                        {(["jd", "pct"] as const).map((u) => (
                          <button
                            key={u}
                            type="button"
                            aria-pressed={unit === u}
                            onClick={() => {
                              setUnit(u);
                              setAmount(null);
                            }}
                            className={`${segBtn(unit === u)} min-w-12`}
                          >
                            {t(`units.${u}`)}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDiscountOpen(false);
                          setDiscountValue("");
                          setAmount(null);
                        }}
                        className="rounded-control px-2 py-2.5 text-[14px] text-muted hover:bg-surface-2"
                      >
                        {t("removeDiscount")}
                      </button>
                    </div>
                    {discountProblem && typed !== "" && (
                      <p role="alert" className="text-[13px] text-red-text-2">
                        {t(`errors.${discountProblem}`)}
                      </p>
                    )}
                  </div>
                )}

                <div role="group" aria-label={t("method")} className={`${segment} grid-cols-4`}>
                  {METHODS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={method === k}
                      onClick={() => setMethod(k)}
                      className={segBtn(method === k)}
                    >
                      {t(`methods.${k}`)}
                    </button>
                  ))}
                </div>

                <div className={`grid gap-3 ${method === "cash" ? "grid-cols-2" : "grid-cols-1"}`}>
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("payNow")}</span>
                    <input
                      value={amount ?? filsToInput(dueBeforeForgive)}
                      onChange={(e) => {
                        setForgive(false);
                        setAmount(e.target.value);
                      }}
                      inputMode="decimal"
                      dir="ltr"
                      className={`${field} num`}
                    />
                  </label>
                  {method === "cash" && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[13px] text-muted">{t("received")}</span>
                      <input
                        value={received}
                        onChange={(e) => setReceived(e.target.value)}
                        inputMode="decimal"
                        dir="ltr"
                        placeholder={t("optional")}
                        className={`${field} num`}
                      />
                    </label>
                  )}
                </div>
                {receivedFils !== null && amountFils !== null && receivedFils > amountFils && (
                  <p className="num text-[15px]">
                    {t("change")}:{" "}
                    <span className="font-semibold">{m(changeDue(receivedFils, amountFils))}</span>
                  </p>
                )}
                {amountProblem && amount !== null && (
                  <p role="alert" className="text-[13px] text-red-text-2">
                    {t("errors.invalid_amount")}
                  </p>
                )}

                {canForgive && (
                  <label className="flex items-start gap-2 rounded-card border border-line p-3 text-[14px]">
                    <input
                      type="checkbox"
                      checked={forgive}
                      onChange={(e) => setForgive(e.target.checked)}
                      className="mt-0.5 size-4"
                    />
                    <span>
                      <span className="block font-medium">{t("forgive", { amount: m(shortBy) })}</span>
                      <span className="block text-muted">{t("forgiveHint")}</span>
                    </span>
                  </label>
                )}

                {discount > 0 && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("discountReason")}</span>
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={200}
                      placeholder={t("reasonExample")}
                      className={field}
                    />
                  </label>
                )}

                {!amountProblem && (
                  <p className={`text-[14px] ${leftAfter > 0 ? "text-amber-text" : "text-muted"}`}>
                    {leftAfter > 0 ? t("leftAfter", { amount: m(leftAfter) }) : t("settled")}
                  </p>
                )}
              </>
            )}

            {error && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
                {error}
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-line bg-surface-3 px-6 py-3.5">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
            >
              {t("cancel")}
            </button>
            {data?.current && (
              <button
                type="submit"
                disabled={!valid || pending}
                className="num rounded-button bg-solid px-5 py-2 font-medium text-white disabled:opacity-50"
              >
                {pending
                  ? t("collecting")
                  : amountFils === 0
                    ? t("forgiveAll")
                    : t("collectAmount", { amount: m(amountFils ?? 0) })}
              </button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
