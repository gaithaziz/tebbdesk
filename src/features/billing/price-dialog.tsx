"use client";

import { useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatMoney, parseMoneyToFils } from "@/lib/format";
import { addVisitServiceAction, getPriceViewAction, setAgreedPriceAction } from "./actions";
import { AddServices } from "./add-services";
import type { getPriceView } from "./service";

type Data = NonNullable<Awaited<ReturnType<typeof getPriceView>>>;

/** The doctor's «what the patient pays»: see what is unpaid, type the price, confirm. No money is taken here. */
export function PriceDialog({
  patientId,
  triggerClassName,
}: {
  patientId: string;
  triggerClassName: string;
}) {
  const t = useTranslations("Billing");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Data | null>(null);
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const m = (n: number) => formatMoney(n, locale);
  const name = data && (locale === "en" && data.patient.nameEn ? data.patient.nameEn : data.patient.nameAr);
  const fils = parseMoneyToFils(price);
  const valid = data !== null && fils !== null && fils < data.eligibleFils;

  async function load() {
    const res = await getPriceViewAction(patientId);
    if (res.ok && "data" in res) setData(res.data);
    else setError(t("errors.unknown"));
  }

  function open() {
    setData(null);
    setPrice("");
    setNote("");
    setConfirming(false);
    setError(null);
    dialog.current?.showModal();
    start(load);
  }

  function save() {
    start(async () => {
      const res = await setAgreedPriceAction({ patientId, price, note });
      if (!res.ok) {
        setError(t(`errors.${res.error}` as "errors.unknown"));
        setConfirming(false);
        return;
      }
      dialog.current?.close();
      router.refresh();
    });
  }

  return (
    <>
      <button type="button" onClick={open} className={triggerClassName}>
        {t("setPrice")}
      </button>
      <dialog
        ref={dialog}
        aria-label={t("priceTitle")}
        className="m-auto max-h-[90vh] w-full max-w-md overflow-y-auto rounded-dialog border border-line bg-surface p-0 text-start shadow-[0_24px_60px_rgba(0,0,0,.18)] backdrop:bg-black/30 max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            if (confirming) save();
            else setConfirming(true);
          }}
          className="flex flex-col gap-4 p-5"
        >
          <div>
            <h2 className="text-[18px] font-semibold">{t("priceTitle")}</h2>
            {name && <p className="text-muted">{name}</p>}
          </div>
          {!data && !error && <p className="text-muted">…</p>}
          {data && data.eligibleFils === 0 && <p className="text-muted">{t("priceNothing")}</p>}
          {data && data.eligibleFils > 0 && (
            <>
              <ul className="divide-y divide-line-soft text-[15px]">
                {data.lines.map((l, i) => (
                  <li key={i} className="flex justify-between gap-3 py-1.5">
                    <span>{l.description}</span>
                    <span className="num">{m(l.fils)}</span>
                  </li>
                ))}
              </ul>
              <p className="flex justify-between gap-3 font-semibold">
                <span>{t("priceDue")}</span>
                <span className="num">{m(data.eligibleFils)}</span>
              </p>
              {data.otherFils > 0 && (
                <p className="text-[14px] text-muted">{t("priceOther", { amount: m(data.otherFils) })}</p>
              )}
            </>
          )}
          {data && data.services.length > 0 && (
            <AddServices
              services={data.services}
              pending={pending}
              onAdd={async (serviceIds) => {
                const res = await addVisitServiceAction({ patientId, serviceIds });
                if (!res.ok) {
                  setError(t(`errors.${res.error}` as "errors.unknown"));
                  return false;
                }
                setConfirming(false);
                await load();
                router.refresh();
                return true;
              }}
            />
          )}
          {data && data.eligibleFils > 0 && (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="font-medium">{t("pricePays")}</span>
                <input
                  inputMode="decimal"
                  value={price}
                  onChange={(e) => {
                    setPrice(e.target.value);
                    setConfirming(false);
                  }}
                  className="num rounded-button border border-line-strong px-3 py-3 text-start text-[22px] focus:border-brand"
                />
              </label>
              {price.trim() !== "" &&
                (valid ? (
                  <p className="num text-muted">{t("priceOff", { amount: m(data.eligibleFils - fils) })}</p>
                ) : (
                  <p role="alert" className="text-[14px] text-red-text-2">
                    {t("priceNotLower", { amount: m(data.eligibleFils) })}
                  </p>
                ))}
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] text-muted">{t("priceNote")}</span>
                <input
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                  className="rounded-button border border-line-strong px-3 py-2 text-start focus:border-brand"
                />
              </label>
              <p className="text-[13px] text-muted">{t("priceHint")}</p>
            </>
          )}
          {error && (
            <p role="alert" className="text-[14px] text-red-text-2">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="min-h-11 rounded-button px-4 text-muted hover:bg-surface-2"
            >
              {t("close")}
            </button>
            {data && data.eligibleFils > 0 && (
              <button
                type="submit"
                disabled={!valid || pending}
                className="min-h-11 rounded-button bg-brand px-4 font-medium text-white disabled:opacity-50"
              >
                {confirming && valid ? t("priceConfirm", { amount: m(fils) }) : t("priceSave")}
              </button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
