import { patientHref } from "@/lib/return-to";
import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import type { DiscountRow } from "./discounts";

/** Finance › Discounts: who waived what. */
export async function DiscountsPanel({
  data,
  canOpenPatient,
  locale,
}: {
  data: { rows: DiscountRow[]; totalFils: number };
  canOpenPatient: boolean;
  locale: Locale;
}) {
  const t = await getTranslations("Finance.discounts");
  const m = (f: number) => formatMoney(f, locale);
  return (
    <Card title={t("title", { total: m(data.totalFils) })}>
      {data.rows.length === 0 ? (
        <p className="px-5 py-4 text-muted">{t("none")}</p>
      ) : (
        <ul className="divide-y divide-line-soft">
          {data.rows.map((r) => {
            const name = locale === "en" && r.patientNameEn ? r.patientNameEn : r.patientName;
            return (
              <li key={r.id} className="flex items-start gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  {canOpenPatient ? (
                    <Link
                      href={patientHref(r.patientId, { record: true, back: "/finance?tab=discounts" })}
                      className="font-medium hover:underline"
                    >
                      {name}
                    </Link>
                  ) : (
                    <span className="font-medium">{name}</span>
                  )}
                  <p className="text-[14px] text-muted">
                    {t("by", { name: r.by })}
                    {r.note && <> · {r.note}</>}
                  </p>
                  <p className="num text-[13px] text-muted">
                    {formatDate(r.at, locale)} · {formatTime(r.at, locale, { suffix: true })}
                  </p>
                </div>
                <span className="num font-semibold">{m(r.fils)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
