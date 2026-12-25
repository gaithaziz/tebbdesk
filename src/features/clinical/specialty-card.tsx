import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import type { PhotoRow } from "@/features/body/photos";
import { activeFindings, type FindingEntry } from "@/features/body/state";
import type { AssignmentView } from "@/features/exercises/service";
import { getMeasurement } from "@/features/measurements/catalog";
import type { Point } from "@/features/measurements/service";
import type { PackageView } from "@/features/packages/service";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber } from "@/lib/format";
import { localToUtc } from "@/lib/tz";

/** What the clinic's specialty follows. Null: the specialty has no such section, or this person may not see it. */
export type SpecialtyData = {
  packages: PackageView[];
  /** The specialty's own measurements, its key one first. */
  readings: { key: string; points: Point[] }[];
  exercises: AssignmentView[] | null;
  photos: PhotoRow[] | null;
  findings: FindingEntry[] | null;
};

/**
 * «متابعة العلاج», the first card of the overview: where the patient stands, by specialty. Only what has been recorded
 * is shown, and a row links to its section when the specialty has one. Photos are a date and a count, never pictures:
 * each view of a picture is audited, and others may see the screen.
 */
export async function SpecialtyCard({
  data,
  sections,
  hrefOf,
  locale,
}: {
  data: SpecialtyData;
  /** The record sections this patient has. */
  sections: ReadonlySet<string>;
  hrefOf: (tab: string) => string;
  locale: Locale;
}) {
  const t = await getTranslations("Clinical.specialty");
  const tp = await getTranslations("Packages");
  const n = (v: number) => formatNumber(v, locale);
  const day = (key: string) => formatDate(localToUtc(key, 12 * 60), locale);
  const value = (v: number) =>
    new Intl.NumberFormat(locale === "ar" ? "ar-JO" : "en", { maximumFractionDigits: 1 }).format(v);

  const rows: { key: string; label: ReactNode; body: ReactNode; note?: ReactNode; tab?: string }[] = [];
  for (const p of data.packages)
    if (!p.cancelled && !p.expired && p.sessionsUsed < p.sessionsTotal)
      rows.push({
        key: p.id,
        label: p.serviceName,
        body: tp("progress", { used: n(p.sessionsUsed), total: n(p.sessionsTotal) }),
        note: p.expiresOn ? tp("validUntil", { date: day(p.expiresOn) }) : undefined,
      });
  for (const { key, points } of data.readings) {
    const def = getMeasurement(key);
    const last = points.at(-1);
    if (!def || !last) continue;
    const delta = last.value - points[0].value;
    rows.push({
      key,
      label: locale === "en" ? def.labelEn : def.labelAr,
      body: (
        <>
          <bdi dir="ltr">
            {value(last.value)}
            <span className="text-[14px] font-normal text-muted">{def.unit}</span>
          </bdi>
        </>
      ),
      // The change is stated, not coloured: whether a lower weight is good is the doctor's call.
      note: (
        <>
          {day(last.date)}
          {delta !== 0 && (
            // No « · » here: beside Arabic digits the dot reads as a zero.
            <span className="ms-3">
              {t.rich("change", {
                n: `${delta > 0 ? "+" : "−"}${value(Math.abs(delta))}`,
                b: (n) => <bdi dir="ltr">{n}</bdi>,
              })}
            </span>
          )}
        </>
      ),
      tab: "progress",
    });
  }
  const exercises = (data.exercises ?? []).filter((x) => !x.stoppedOn);
  if (exercises.length)
    rows.push({ key: "exercises", label: t("exercises"), body: n(exercises.length), tab: "exercises" });
  const findings = activeFindings(data.findings ?? []);
  if (findings.size) rows.push({ key: "body", label: t("findings"), body: n(findings.size), tab: "body" });
  const lastPhoto = data.photos?.at(-1);
  if (lastPhoto)
    rows.push({
      key: "photos",
      label: t("photos"),
      body: n(data.photos!.length),
      note: t("lastPhoto", { date: formatDate(lastPhoto.uploadedAt, locale) }),
      tab: "photos",
    });
  if (rows.length === 0) return null;

  return (
    <Card title={t("title")}>
      <dl className="divide-y divide-line-soft">
        {rows.map((r) => (
          <div key={r.key} className="flex min-h-12 flex-wrap items-baseline gap-x-3 px-5 py-2.5">
            <dt className="min-w-0 flex-1 text-[15px]">
              {r.tab && sections.has(r.tab) ? (
                <Link href={hrefOf(r.tab)} className="text-brand hover:underline">
                  {r.label}
                </Link>
              ) : (
                r.label
              )}
            </dt>
            <dd className="num text-end text-[16px] font-semibold">
              {r.body}
              {r.note && <span className="block text-[13px] font-normal text-muted">{r.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
