"use client";

import { ActiveToggle } from "./active-toggle";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "@/i18n/navigation";
import { createServiceAction, updateServiceAction, type SettingsResult } from "./actions";

export type EditableService = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  durationMin: number;
  /** JD as plain text for the field, e.g. "35" or "35.500". */
  price: string;
  isBookableOnline: boolean;
};

const field = "rounded-button border border-line-strong px-3 py-2.5 text-start focus:border-brand";

export function ServiceFormDialog({
  service,
  active,
  triggerClassName,
}: {
  service?: EditableService;
  active?: boolean;
  triggerClassName: string;
}) {
  const t = useTranslations("Settings.services");
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<SettingsResult | null>(null);
  const [nonce, setNonce] = useState(0);
  const creating = !service;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (n: string) => String(form.get(n) ?? "");
    const payload = {
      ...(service ? { id: service.id } : {}),
      nameAr: text("nameAr"),
      nameEn: text("nameEn"),
      durationMin: text("durationMin"),
      price: text("price"),
      isBookableOnline: form.get("isBookableOnline") === "on",
    };
    startTransition(async () => {
      const res = service ? await updateServiceAction(payload) : await createServiceAction(payload);
      setResult(res);
      if (res.ok) {
        dialog.current?.close();
        router.refresh();
      }
    });
  }

  const fields = result && !result.ok && result.error === "validation" ? result.fields : {};
  const err = (name: string) => {
    const code = fields[name];
    if (!code) return null;
    const known = ["nameRequired", "durationInvalid", "priceInvalid"];
    return (
      <span role="alert" className="text-[13px] text-red-text-2">
        {t(`errors.${known.includes(code) ? code : "invalid"}`)}
      </span>
    );
  };
  const topError = result && !result.ok && result.error !== "validation" ? t(`errors.${result.error}`) : null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setResult(null);
          setNonce((n) => n + 1);
          dialog.current?.showModal();
        }}
        className={triggerClassName}
      >
        {creating ? t("add") : t("edit")}
      </button>
      <dialog
        ref={dialog}
        aria-label={creating ? t("addTitle") : t("editTitle")}
        className="m-auto w-full max-w-md max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none rounded-dialog border border-line bg-surface p-0 shadow-[0_24px_60px_rgba(0,0,0,.18)] backdrop:bg-black/30"
      >
        <form key={nonce} onSubmit={onSubmit} noValidate className="flex flex-col">
          <h2 className="border-b border-line px-6 py-4 text-[18px] font-semibold">
            {creating ? t("addTitle") : t("editTitle")}
          </h2>
          <div className="flex flex-col gap-4 px-6 py-5">
            {topError && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
                {topError}
              </p>
            )}
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-medium">{t("nameAr")} *</span>
              <input name="nameAr" defaultValue={service?.nameAr} autoComplete="off" className={field} />
              {err("nameAr")}
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-medium">{t("nameEn")}</span>
              <input
                name="nameEn"
                dir="ltr"
                defaultValue={service?.nameEn ?? ""}
                autoComplete="off"
                className={field}
              />
            </label>
            <div className="grid grid-cols-2 gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("duration")} *</span>
                <input
                  name="durationMin"
                  dir="ltr"
                  inputMode="numeric"
                  defaultValue={service?.durationMin ?? 30}
                  className={`${field} num`}
                />
                {err("durationMin")}
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("price")}</span>
                <input
                  name="price"
                  dir="ltr"
                  inputMode="decimal"
                  defaultValue={service?.price ?? ""}
                  className={`${field} num`}
                />
                <span className="text-[13px] text-muted">{t("priceFree")}</span>
                {err("price")}
              </label>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="isBookableOnline"
                defaultChecked={service?.isBookableOnline ?? true}
                className="size-4"
              />
              <span>{t("bookableOnline")}</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 border-t border-line bg-surface-3 px-6 py-3.5">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
            >
              {t("cancel")}
            </button>
            <button
              type="submit"
              disabled={pending}
              className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {pending ? t("saving") : t("save")}
            </button>
          </div>
        </form>
        {service && active !== undefined && (
          <div className="border-t border-line px-4 py-2">
            <ActiveToggle id={service.id} active={active} onSaved={() => dialog.current?.close()} />
          </div>
        )}
      </dialog>
    </>
  );
}
