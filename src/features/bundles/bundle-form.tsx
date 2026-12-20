"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatNumber } from "@/lib/format";
import { saveBundleAction, setBundleActiveAction } from "./actions";

export type EditableBundle = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  /** JD as plain text. */
  price: string;
  lines: { serviceId: string; sessions: number }[];
  validDays: number | null;
  isBookableOnline: boolean;
  active: boolean;
};

const field = "rounded-button border border-line-strong bg-surface px-3 py-2.5 text-start focus:border-brand";
const MAX_LINES = 12;

export function BundleFormDialog({
  bundle,
  services,
  triggerClassName,
}: {
  bundle?: EditableBundle;
  services: { id: string; name: string }[];
  triggerClassName: string;
}) {
  const t = useTranslations("Settings.bundles");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const fresh = () => [{ serviceId: services[0]?.id ?? "", sessions: 8 }];
  const [lines, setLines] = useState(bundle?.lines ?? fresh());

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (n: string) => String(form.get(n) ?? "");
    setFailed(false);
    start(async () => {
      const res = await saveBundleAction({
        id: bundle?.id,
        nameAr: text("nameAr"),
        nameEn: text("nameEn"),
        price: text("price"),
        lines,
        validDays: text("validDays") ? Number(text("validDays")) : null,
        isBookableOnline: form.get("isBookableOnline") === "on",
      });
      if (res.ok) {
        dialog.current?.close();
        router.refresh();
      } else setFailed(true);
    });
  }

  return (
    <>
      <button
        type="button"
        className={triggerClassName}
        onClick={() => {
          setFailed(false);
          setLines(bundle?.lines ?? fresh());
          dialog.current?.showModal();
        }}
      >
        {bundle ? t("edit") : t("add")}
      </button>
      <dialog
        ref={dialog}
        aria-label={bundle ? t("editTitle") : t("add")}
        className="m-auto w-full max-w-md max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none rounded-dialog border border-line bg-surface p-0 shadow-[0_24px_60px_rgba(0,0,0,.18)] backdrop:bg-black/30"
      >
        <form onSubmit={onSubmit} className="flex flex-col">
          <h2 className="border-b border-line px-6 py-4 text-[18px] font-semibold">
            {bundle ? t("editTitle") : t("add")}
          </h2>
          <div className="flex max-h-[65vh] flex-col gap-4 overflow-y-auto px-6 py-5">
            {failed && (
              <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
                {t("invalid")}
              </p>
            )}
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-medium">{t("nameAr")} *</span>
              <input name="nameAr" required defaultValue={bundle?.nameAr} className={field} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-medium">{t("nameEn")}</span>
              <input name="nameEn" dir="ltr" defaultValue={bundle?.nameEn ?? ""} className={field} />
            </label>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[14px] font-medium">{t("lines")}</legend>
              {lines.map((l, i) => (
                <div key={i} className="flex items-end gap-2">
                  <label className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("service")}</span>
                    <select
                      value={l.serviceId}
                      onChange={(e) =>
                        setLines(lines.map((x, k) => (k === i ? { ...x, serviceId: e.target.value } : x)))
                      }
                      className={field}
                    >
                      {services.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex w-24 flex-col gap-1">
                    <span className="text-[13px] text-muted">{t("sessions")}</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      required
                      dir="ltr"
                      value={l.sessions || ""}
                      onChange={(e) =>
                        setLines(
                          lines.map((x, k) => (k === i ? { ...x, sessions: Number(e.target.value) } : x)),
                        )
                      }
                      className={`${field} num`}
                    />
                  </label>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      aria-label={t("removeLine", { n: formatNumber(i + 1, locale) })}
                      onClick={() => setLines(lines.filter((_, k) => k !== i))}
                      className="rounded-button px-2 py-2.5 text-red-text-2 hover:bg-surface-2"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
              {lines.length < Math.min(MAX_LINES, services.length) && (
                <button
                  type="button"
                  onClick={() =>
                    setLines([
                      ...lines,
                      {
                        serviceId: services.find((s) => !lines.some((l) => l.serviceId === s.id))!.id,
                        sessions: 1,
                      },
                    ])
                  }
                  className="self-start text-[14px] font-medium text-brand hover:underline"
                >
                  {t("addLine")}
                </button>
              )}
            </fieldset>
            <div className="grid grid-cols-2 gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("price")} *</span>
                <input
                  name="price"
                  required
                  dir="ltr"
                  inputMode="decimal"
                  defaultValue={bundle?.price}
                  className={`${field} num`}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-medium">{t("validDays")}</span>
                <input
                  name="validDays"
                  type="number"
                  min={1}
                  max={1000}
                  dir="ltr"
                  defaultValue={bundle?.validDays ?? ""}
                  className={`${field} num`}
                />
              </label>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="isBookableOnline"
                defaultChecked={bundle?.isBookableOnline ?? true}
                className="size-4"
              />
              <span>{t("bookableOnline")}</span>
            </label>
          </div>
          <div className="flex items-center gap-2 border-t border-line bg-surface-3 px-6 py-3.5">
            {bundle && (
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const res = await setBundleActiveAction({ id: bundle.id, active: !bundle.active });
                    if (res.ok) {
                      dialog.current?.close();
                      router.refresh();
                    } else setFailed(true);
                  })
                }
                className="text-[14px] text-red-text-2 hover:underline"
              >
                {bundle.active ? t("stop") : t("start")}
              </button>
            )}
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="ms-auto rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
            >
              {t("cancel")}
            </button>
            <button
              type="submit"
              disabled={pending}
              className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {t("save")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
