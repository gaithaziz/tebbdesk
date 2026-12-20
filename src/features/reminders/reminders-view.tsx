import { Card } from "@/components/ui/card";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { formatDate, formatTime } from "@/lib/format";
import { SendLink } from "./send-link";
import type { ReminderRow } from "./service";

/** «تذكيرات للإرسال»: tomorrow's appointments with a ready-to-send WhatsApp message (manual mode). */
export async function RemindersToSend({
  rows,
  canEdit = false,
  locale,
}: {
  rows: ReminderRow[];
  /** May change the message text: shows the link to it. */
  canEdit?: boolean;
  locale: Locale;
}) {
  const t = await getTranslations("Reminders");
  const history = rows.filter((r) => r.status === "sent_manual");
  const list = (items: ReminderRow[]) => (
    <ul className="divide-y divide-line-soft">
      {items.map((r) => {
        const sent = r.status === "sent_manual";
        return (
          <li
            key={r.id}
            className="grid min-h-14 grid-cols-[3.5rem_minmax(0,1fr)] sm:grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-2"
          >
            <span className="num text-[16px] font-medium">{formatTime(r.startsAt, locale)}</span>
            <div className="min-w-0">
              <p className="truncate text-[16px] font-medium">
                {locale === "en" && r.patient.nameEn ? r.patient.nameEn : r.patient.nameAr}
              </p>
              <p className="wrap-anywhere text-[14px] text-muted">
                {r.branchName} · {r.serviceName} ·{" "}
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
                startsAt={r.startsAt.toISOString()}
                label={t("send")}
                className="max-sm:col-span-2 inline-flex items-center min-h-11 rounded-button border border-wa-line bg-wa-bg px-3 text-[14px] font-medium text-wa-text hover:bg-wa-line"
              />
            )}
          </li>
        );
      })}
    </ul>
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
        {rows.length === 0 && <p className="p-5 text-muted">{t("empty")}</p>}
        {list(rows.filter((r) => r.status === "pending_manual"))}
        {history.length > 0 && (
          <details>
            <summary className="cursor-pointer p-4">{t("history")}</summary>
            {list(history)}
          </details>
        )}
      </Card>
      {canEdit && (
        <p className="mt-2">
          <Link href="/settings/reminders" className="text-[14px] font-medium text-brand hover:underline">
            {t("edit")}
          </Link>
        </p>
      )}
    </section>
  );
}
