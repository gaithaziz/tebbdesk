"use client";

import { formatDate, formatTime } from "@/lib/format";
import type { Locale } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { SlotPicker } from "./slot-picker";

/** Change or cancel from the patient's link. Both are checked again on the server (notice window, free slot). */
export function ManageActions({
  current,
  branchId,
  token,
  serviceId,
  extraServiceIds,
  bundleId,
  practitionerId,
}: {
  current: string;
  branchId: string;
  token: string;
  serviceId: string;
  extraServiceIds: string[];
  bundleId: string | null;
  practitionerId: string;
}) {
  const t = useTranslations("Book.manage");
  const locale = useLocale() as Locale;
  const when = (s: string) =>
    formatDate(new Date(s), locale) + " · " + formatTime(new Date(s), locale, { suffix: true });
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "change" | "cancel">("idle");
  const [start, setStart] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(body: object) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/book/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, ...body }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (json.ok) {
        setMode("idle");
        router.refresh();
      } else
        setError(
          t.has(`errors.${json.error}`) ? t(`errors.${json.error}` as "errors.unknown") : t("errors.unknown"),
        );
    } catch {
      setError(t("errors.unknown"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {mode === "idle" && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setMode("change")}
            className="min-h-11 rounded-button border border-line-strong px-5 py-2 font-medium hover:bg-surface-2"
          >
            {t("change")}
          </button>
          <button
            type="button"
            onClick={() => setMode("cancel")}
            className="min-h-11 rounded-button border border-line-strong px-5 py-2 font-medium text-red-text-2 hover:bg-surface-2"
          >
            {t("cancel")}
          </button>
        </div>
      )}
      {mode === "change" && (
        <div className="flex flex-col gap-4">
          <h3 className="text-[16px] font-semibold">{t("pickNew")}</h3>
          <SlotPicker
            branchId={branchId}
            key={`${serviceId}:${practitionerId}`}
            serviceId={serviceId}
            extraServiceIds={extraServiceIds}
            bundleId={bundleId}
            practitionerId={practitionerId}
            value={start}
            onPick={setStart}
          />
          {start && (
            <p>
              {t("when")} · {when(current)}
              <br />
              {t("change")} · {when(start)}
            </p>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              disabled={!start || busy}
              onClick={() => start && send({ action: "change", startsAt: start, practitionerId: null })}
              className="min-h-11 rounded-button bg-brand px-5 py-2 font-medium text-white disabled:opacity-50"
            >
              {t("confirmChange")}
            </button>
            <button
              type="button"
              onClick={() => setMode("idle")}
              className="px-3 py-2 text-muted hover:underline"
            >
              {t("back")}
            </button>
          </div>
        </div>
      )}
      {mode === "cancel" && (
        <div role="alertdialog" aria-label={t("cancelTitle")} className="rounded-card border border-line p-4">
          <p className="font-medium">{t("cancelTitle")}</p>
          <p className="mt-1 text-[14px] text-muted">{t("cancelBody")}</p>
          <div className="mt-3 flex gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => send({ action: "cancel" })}
              className="min-h-11 rounded-button bg-red-fill px-5 py-2 font-medium text-white disabled:opacity-60"
            >
              {t("confirmCancel")}
            </button>
            <button
              type="button"
              onClick={() => setMode("idle")}
              className="px-3 py-2 text-muted hover:underline"
            >
              {t("keep")}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-control bg-red-bg px-3 py-2 text-[15px] text-red-text">
          {error}
        </p>
      )}
    </div>
  );
}
