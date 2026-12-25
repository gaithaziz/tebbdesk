import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber } from "@/lib/format";
import { fieldsOf, type Field, type FormTemplate, type FormValues } from "./template";

const label = (o: { labelAr: string; labelEn: string }, locale: Locale) =>
  locale === "en" ? o.labelEn : o.labelAr;

function show(f: Field, v: unknown, locale: Locale, yes: string, no: string): string {
  switch (f.type) {
    case "number":
      return `${new Intl.NumberFormat(locale === "ar" ? "ar-JO" : "en", { maximumFractionDigits: f.decimals ?? 3 }).format(v as number)}${f.unit ? ` ${f.unit}` : ""}`;
    case "scale":
      return `${formatNumber(v as number, locale)} / ${formatNumber(f.max, locale)}`;
    case "boolean":
      return v ? yes : no;
    case "date":
      return formatDate(new Date(`${v as string}T12:00:00Z`), locale);
    case "select":
      return label(
        f.options.find((o) => o.value === v) ?? { labelAr: String(v), labelEn: String(v) },
        locale,
      );
    case "multiselect":
      return (v as string[])
        .map((x) => label(f.options.find((o) => o.value === x) ?? { labelAr: x, labelEn: x }, locale))
        .join("، ");
    default:
      return String(v);
  }
}

/** The read view of a stored form: only the fields that have a value, grouped by section. */
export async function FormView({
  template,
  values,
  locale,
}: {
  template: FormTemplate;
  values: FormValues;
  locale: Locale;
}) {
  const t = await getTranslations("Forms");
  const filled = new Set(
    fieldsOf(template)
      .filter((f) => values[f.key] !== undefined)
      .map((f) => f.key),
  );
  if (filled.size === 0) return <p className="text-[14px] text-muted">{t("emptyForm")}</p>;
  return (
    <div className="flex flex-col gap-4">
      {template.sections.map((s) => {
        const fields = s.fields.filter((f) => filled.has(f.key));
        if (fields.length === 0) return null;
        return (
          <section key={s.titleEn}>
            <h3 className="text-[13px] font-semibold text-muted">
              {label({ labelAr: s.titleAr, labelEn: s.titleEn }, locale)}
            </h3>
            <dl className="mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-4 gap-y-1.5 text-[15px]">
              {fields.map((f) => (
                <div key={f.key} className="contents">
                  <dt className="text-muted">{label(f, locale)}</dt>
                  <dd
                    className={
                      f.type === "number" || f.type === "scale" || f.type === "date"
                        ? "num"
                        : "whitespace-pre-wrap"
                    }
                  >
                    {show(f, values[f.key], locale, t("yes"), t("no"))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
    </div>
  );
}
