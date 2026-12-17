import { AddFold } from "@/components/ui/add-fold";
import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import type { Locale } from "@/i18n/routing";
import { formatDate } from "@/lib/format";
import { getPack } from "@/features/packs";
import { CATALOG, getMeasurement } from "./catalog";
import { AddMeasurement } from "./add-measurement";
import { LineChart } from "./line-chart";
import type { Point } from "./service";

const fmt = (n: number, locale: Locale) =>
  new Intl.NumberFormat(locale === "ar" ? "ar-JO" : "en", { maximumFractionDigits: 1 }).format(n);

/** The record's Progress tab: one card per measurement the pack tracks (or that has data), with its chart. */
export async function ProgressTab({
  patientId,
  pack,
  series,
  canWrite,
  locale,
}: {
  patientId: string;
  pack: string;
  series: Record<string, Point[]>;
  canWrite: boolean;
  locale: Locale;
}) {
  const t = await getTranslations("Progress");
  const keys = Object.keys(series).filter((k) => series[k].length && getMeasurement(k));
  const options = getPack(pack)
    .measurements.filter((k) => CATALOG[k])
    .map((k) => ({
      key: k,
      labelAr: CATALOG[k].labelAr,
      labelEn: CATALOG[k].labelEn,
      unit: CATALOG[k].unit,
    }));
  return (
    <section className="mt-5 flex flex-col gap-4">
      {canWrite && options.length > 0 && (
        <AddFold label={t("add")}>
          <AddMeasurement patientId={patientId} options={options} />
        </AddFold>
      )}
      {keys.length === 0 && <p className="text-muted">{t("none")}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {keys.map((k) => {
          const def = CATALOG[k];
          const pts = series[k] ?? [];
          const first = pts[0];
          const last = pts[pts.length - 1];
          const delta = first && last && pts.length > 1 ? last.value - first.value : null;
          const better = delta !== null && delta !== 0 ? (def.lowerIsBetter ? delta < 0 : delta > 0) : null;
          const name = locale === "en" ? def.labelEn : def.labelAr;
          return (
            <Card
              key={k}
              title={name}
              aside={
                last ? (
                  <span className="num text-[13px] text-muted">
                    {formatDate(new Date(`${last.date}T12:00:00Z`), locale)}
                  </span>
                ) : undefined
              }
              bodyClassName="p-5"
            >
              {last ? (
                <>
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="num text-[28px] font-semibold">{fmt(last.value, locale)}</span>
                    <span className="text-[14px] text-muted">{def.unit}</span>
                    {delta !== null && delta !== 0 && (
                      <span
                        className={`num basis-full text-[14px] ${better ? "text-good-text" : "text-amber-text"}`}
                      >
                        {delta > 0 ? "+" : "−"}
                        {fmt(Math.abs(delta), locale)} {t("sinceFirst")}
                      </span>
                    )}
                  </p>
                  {pts.length > 1 && (
                    <>
                      <LineChart points={pts} label={name} locale={locale} />
                      <details>
                        <summary className="cursor-pointer py-2 text-sm">{t("history")}</summary>
                        <ul>
                          {[...pts].reverse().map((pt, i) => (
                            <li key={i} className="num">
                              {formatDate(new Date(pt.date + "T12:00:00Z"), locale)} · {fmt(pt.value, locale)}{" "}
                              {def.unit}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </>
                  )}
                </>
              ) : (
                <p className="text-[14px] text-muted">{t("noReadings")}</p>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
