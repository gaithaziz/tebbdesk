import { Card } from "@/components/ui/card";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatTime } from "@/lib/format";
import { SendLink } from "./send-link";
import type { ReminderRow } from "./service";
import { renderReminder } from "./custom-text";
import { whatsappLink } from "./template";

/** «تذكيرات للإرسال»: tomorrow's appointments with a ready-to-send WhatsApp message (manual mode). */
export async function RemindersToSend({
  rows,
  clinicNameAr,
  customText = null,
  locale,
}: {
  rows: ReminderRow[];
  clinicNameAr: string;
  /** The clinic's own text (Pro), already validated and plan-checked by the caller; null = the default. */
  customText?: string | null;
  locale: Locale;
}) {
  const t = await getTranslations("Reminders");
  // Patients get the message in Arabic whatever language the staff use.
  const ta = await getTranslations({ locale: "ar", namespace: "Reminders" });

  const list = (
    <>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-[14px] text-muted">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-line-soft">
          {rows.map((r) => {
            const vars = {
              patient: r.patient.nameAr,
              clinic: clinicNameAr,
              doctor: r.doctorName,
              date: formatDate(r.startsAt, "ar"),
              time: formatTime(r.startsAt, "ar", { suffix: true }),
            };
            const text = customText ? renderReminder(customText, vars) : ta("template", vars);
            const sent = r.status === "sent_manual";
            return (
              <li
                key={r.id}
                className="grid min-h-14 grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-2"
              >
                <span className="num text-[16px] font-medium">{formatTime(r.startsAt, locale)}</span>
                <div className="min-w-0">
                  <p className="truncate text-[16px] font-medium">
                    {locale === "en" && r.patient.nameEn ? r.patient.nameEn : r.patient.nameAr}
                  </p>
                  <p className="truncate text-[14px] text-muted">
                    {r.serviceName} ·{" "}
                    <span className={r.appointmentStatus === "booked" ? "text-amber-text" : ""}>
                      {r.appointmentStatus === "booked" ? t("unconfirmed") : t("confirmed")}
                    </span>
                  </p>
                </div>
                {sent ? (
                  <span className="text-[14px] text-muted">✓ {t("sent")}</span>
                ) : (
                  <SendLink
                    id={r.id}
                    href={whatsappLink(r.patient.phone, text)}
                    label={t("send")}
                    className="inline-flex items-center min-h-9 rounded-button border border-wa-line bg-wa-bg px-3 text-[14px] font-medium text-wa-text hover:bg-wa-line"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
  // The tab above is the visible title; the heading stays for screen readers.
  return (
    <section>
      <h2 className="sr-only">{t("title")}</h2>
      <Card
        title={t("tomorrow")}
        aside={
          rows[0] && (
            <span className="num text-muted">{formatDate(rows[0].startsAt, locale, { weekday: true })}</span>
          )
        }
      >
        {list}
      </Card>
    </section>
  );
}
