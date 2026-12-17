import { getTranslations } from "next-intl/server";
import { formatNumber } from "@/lib/format";
import type { Locale } from "@/i18n/routing";
import type { buildToday } from "./summary";

export async function DaySummary({
  counts,
  locale,
}: {
  counts: ReturnType<typeof buildToday>["counts"];
  locale: Locale;
}) {
  const t = await getTranslations("Today");
  const ta = await getTranslations("Appointments");
  const parts = [
    [t("columns.coming"), counts.coming, "var(--line-strong)"],
    [t("columns.waiting"), counts.waiting, "var(--amber-fill)"],
    [t("columns.withDoctor"), counts.withDoctor, "color-mix(in oklab, var(--brand) 55%, var(--surface))"],
    [t("done"), counts.done, "var(--brand)"],
    ...(counts.noShow ? [[ta("status.no_show"), counts.noShow, "var(--red-fill)"] as const] : []),
  ] as const;
  const active = parts.filter(([, value]) => value > 0);
  return (
    <section
      aria-label={t("flow")}
      className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-card border border-line bg-surface p-4 sm:px-6"
    >
      <div className="flex items-center gap-3 max-sm:w-full sm:gap-4">
        <div className="relative grid size-16 shrink-0 place-items-center sm:size-20">
          <svg
            viewBox="0 0 40 40"
            aria-hidden
            className="absolute inset-0 size-full -rotate-90 fill-none stroke-4"
          >
            {!active.length && <circle cx="20" cy="20" r="17" stroke="var(--line)" />}
            {active.map(([label, value, color], index) => {
              const offset = (active.slice(0, index).reduce((sum, [, n]) => sum + n, 0) * 100) / counts.total;
              const length = (value * 100) / counts.total;
              const gap = active.length === 1 ? 0 : Math.min(1.2, length / 3);
              return (
                <circle
                  key={label}
                  cx="20"
                  cy="20"
                  r="17"
                  pathLength="100"
                  stroke={color}
                  strokeDasharray={`${length - gap} 100`}
                  strokeDashoffset={-offset}
                />
              );
            })}
          </svg>
          <strong className="num text-xl sm:text-2xl">{formatNumber(counts.total, locale)}</strong>
        </div>
        <p className="font-semibold sm:max-w-24">{t("appointmentsToday")}</p>
      </div>
      <dl className="grid flex-1 basis-full grid-cols-2 gap-x-4 gap-y-1 sm:flex sm:basis-80 sm:flex-wrap sm:gap-x-0">
        {parts.map(([label, value, color]) => (
          <div
            key={label}
            className="flex items-center justify-between gap-1 sm:flex-1 sm:flex-col sm:items-start sm:border-s sm:border-line sm:px-4"
          >
            <dt className="flex items-center gap-1.5 text-sm text-muted">
              <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
              {label}
            </dt>
            <dd className="num text-base font-semibold sm:text-2xl">{formatNumber(value, locale)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
