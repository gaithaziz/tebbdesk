"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber, formatTime } from "@/lib/format";
import { exportUrlAction, requestExportAction } from "./actions";

export type ExportDto = {
  id: string;
  status: "queued" | "running" | "ready" | "failed";
  createdAt: string;
  expiresAt: string | null;
  expired: boolean;
  parts: { index: number; sizeBytes: number }[];
};

const mb = (n: number) => Math.max(0.1, Math.round((n / 1024 ** 2) * 10) / 10);

/** Owner: ask for all of the clinic's data, watch it build, download the parts through short-lived links. */
export function ExportPanel({ exports, storageReady }: { exports: ExportDto[]; storageReady: boolean }) {
  const t = useTranslations("Export");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const building = exports.some((e) => e.status === "queued" || e.status === "running");

  // While something builds, look again every few seconds.
  useEffect(() => {
    if (!building) return;
    const h = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(h);
  }, [building, router]);

  const code = (c: string | undefined) =>
    t.has(`errors.${c}`) ? t(`errors.${c}` as "errors.unknown") : t("errors.unknown");

  const renderExports = (exports: ExportDto[]) => (
    <ul className="divide-y divide-line-soft">
      {exports.map((e) => {
        const at = new Date(e.createdAt);
        const state = e.expired ? "expired" : e.status;
        return (
          <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
            <span className="num text-[15px]">
              {formatDate(at, locale)} · {formatTime(at, locale, { suffix: true })}
            </span>
            <span className={`text-[14px] ${e.status === "failed" ? "text-red-text-2" : "text-muted"}`}>
              {t(`status.${state}`)}
            </span>
            {e.status === "ready" && !e.expired && (
              <span className="flex flex-wrap items-center gap-3">
                {e.parts.map((p) => (
                  <button
                    key={p.index}
                    type="button"
                    className="text-[14px] font-medium text-brand hover:underline"
                    onClick={async () => {
                      setError(null);
                      const res = await exportUrlAction({ id: e.id, part: p.index });
                      if (res.ok && "url" in res) window.location.assign(res.url);
                      else setError(code(res.ok ? "unknown" : res.error));
                    }}
                  >
                    {t("part", {
                      n: formatNumber(p.index, locale),
                      mb: formatNumber(mb(p.sizeBytes), locale),
                    })}
                  </button>
                ))}
              </span>
            )}
            {e.expiresAt && !e.expired && e.status === "ready" && (
              <span className="num ms-auto text-[13px] text-muted">
                {t("expires", { date: formatDate(new Date(e.expiresAt), locale) })}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-card border border-line bg-surface p-5">
        <p className="text-[15px]">{t("what")}</p>
        <p className="mt-1 text-[14px] text-muted">{t("safety")}</p>
        <button
          type="button"
          disabled={pending || building || !storageReady}
          onClick={() =>
            start(async () => {
              setError(null);
              const res = await requestExportAction();
              if (res.ok) router.refresh();
              else setError(code(res.error));
            })
          }
          className="mt-4 rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
        >
          {building ? t("building") : t("request")}
        </button>
        {!storageReady && <p className="mt-2 text-[14px] text-amber-text">{t("noStorage")}</p>}
        {error && (
          <p role="alert" className="mt-3 text-[14px] text-red-text-2">
            {error}
          </p>
        )}
      </section>

      <section className="rounded-card border border-line bg-surface" aria-label={t("history")}>
        <h2 className="border-b border-line-soft px-5 py-3 text-[16px] font-semibold">{t("history")}</h2>
        {exports.length === 0 ? (
          <p className="px-5 py-6 text-muted">{t("none")}</p>
        ) : (
          <>
            {renderExports(exports.slice(0, 1))}
            {exports.length > 1 && (
              <details>
                <summary className="cursor-pointer p-4">
                  {t("history")} ({formatNumber(exports.length - 1, locale)})
                </summary>
                {renderExports(exports.slice(1))}
              </details>
            )}
          </>
        )}
      </section>
    </div>
  );
}
