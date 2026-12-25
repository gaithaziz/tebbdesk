import { patientHref } from "@/lib/return-to";
import { DaySummary } from "./day-summary";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import type { AppointmentView } from "@/features/appointments/service";
import { WalkIn } from "@/features/appointments/walk-in";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { CollectDialog } from "@/features/billing/collect-dialog";
import { PriceDialog } from "@/features/billing/price-dialog";
import { formatDate, formatMoney, formatNumber, formatTime } from "@/lib/format";
import { AutoRefresh } from "./auto-refresh";
import { FlowButton } from "./flow-button";
import { DEFAULT_AMBER_MIN, buildToday, waitingMinutes } from "./summary";

const action = "inline-flex min-h-11 items-center rounded-button px-4 font-medium";
const primary = `${action} bg-brand text-white hover:bg-brand-hover`;
const secondary = `${action} border border-line-strong hover:bg-surface-2`;

/**
 * Today for someone who only sees their own patients (docs/DESIGN.md › Doctor's Today): the patient in front of them
 * or the next one, with the record one tap away, then who is waiting, then their day. No desk work (other doctors, the
 * hour scale); collecting only when the clinic gives the doctor role that permission.
 */
export async function DoctorToday({
  now,
  appointments,
  canFlow,
  finishedUnpaid,
  canCollect,
  approvals,
  reminders,
  reminderCount,
  followUps,
  followUpCount,
  tab,
  locale,
}: {
  now: Date;
  appointments: AppointmentView[];
  canFlow: boolean;
  /** Finished today and still unpaid: what is owed, or for a doctor who can't collect, what they may reprice. */
  finishedUnpaid: { patientId: string; name: string; fils: number; canPrice: boolean }[];
  canCollect: boolean;
  approvals?: ReactNode;
  reminders?: ReactNode;
  reminderCount: number;
  followUps: ReactNode;
  followUpCount: number;
  tab: "coming" | "reminders" | "followups";
  locale: Locale;
}) {
  const t = await getTranslations("Today");
  const ta = await getTranslations("Appointments");
  const tr = await getTranslations("Reminders");
  const { columns, counts } = buildToday(appointments, now);
  const n = (v: number) => formatNumber(v, locale);
  const name = (a: AppointmentView) =>
    locale === "en" && a.patient.nameEn ? a.patient.nameEn : a.patient.nameAr;
  const service = (a: AppointmentView) =>
    locale === "en" && a.service.nameEn ? a.service.nameEn : a.service.nameAr;

  // In front of the doctor: the session under way, or whoever has waited longest, or the next booking.
  const focus = columns.withDoctor[0] ?? columns.waiting[0] ?? columns.coming[0] ?? null;
  const heading =
    focus?.status === "in_session"
      ? t("doctor.now")
      : focus?.status === "arrived"
        ? t("doctor.waitingForYou")
        : t("doctor.next");
  const waitingRest = columns.waiting.filter((a) => a.id !== focus?.id);
  const earlier = appointments.filter((a) => a.status === "completed" || a.status === "no_show");
  const day = appointments
    .filter((a) => !earlier.includes(a) && a !== focus && !waitingRest.includes(a))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const wait = (a: AppointmentView) => {
    const minutes = waitingMinutes(a.arrivedAt, now);
    return (
      <span className={`num ${minutes > DEFAULT_AMBER_MIN ? "font-medium text-amber-text" : ""}`}>
        {t("waiting", { n: n(minutes) })}
      </span>
    );
  };

  const renderList = (day: AppointmentView[]) => (
    <ul className="divide-y divide-line-soft">
      {day.map((a) => {
        const over = a.status === "completed" || a.status === "no_show";
        return (
          <li key={a.id}>
            <Link
              href={patientHref(a.patient.id, { record: true, back: "/" })}
              className={`grid min-h-14 grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-3 px-5 py-2.5 hover:bg-surface-3 ${a.id === focus?.id ? "bg-surface-2" : ""}`}
            >
              <span className={`num text-[15px] ${over ? "text-muted" : "font-medium"}`}>
                {formatTime(a.startsAt, locale)}
              </span>
              <span className="min-w-0">
                <span className={`block truncate text-[15px] ${over ? "text-muted" : "font-medium"}`}>
                  {name(a)}
                </span>
                <span className="block truncate text-[13px] text-muted">{service(a)}</span>
              </span>
              <span
                className={`text-[13px] ${a.status === "no_show" ? "text-red-text-2" : a.status === "in_session" ? "font-medium text-brand" : "text-muted"}`}
              >
                {ta(`status.${a.status}`)}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
  return (
    <Page>
      <AutoRefresh />
      <PageHeader
        title={t("doctor.title")}
        meta={formatDate(now, locale, { weekday: true })}
        actions={
          canFlow ? (
            <WalkIn className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2" />
          ) : undefined
        }
      />
      <DaySummary counts={counts} locale={locale} />
      {approvals && <div className="mb-4">{approvals}</div>}

      <div className="grid items-start gap-4 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
          <Card label={heading}>
            {focus ? (
              <div className="p-5 sm:p-6">
                <p className="text-[14px] text-muted">
                  {heading}
                  {focus.status === "arrived" && <> · {wait(focus)}</>}
                  {(focus.status === "booked" || focus.status === "confirmed") && (
                    <span className="num"> · {formatTime(focus.startsAt, locale)}</span>
                  )}
                </p>
                <h2 className="mt-1 text-[22px] font-semibold leading-tight">{name(focus)}</h2>
                <p className="mt-1 text-[15px] text-ink-2">{service(focus)}</p>
                {focus.patient.allergies.length > 0 && (
                  <p className="mt-3 rounded-control bg-red-bg px-3 py-2 text-[15px] font-medium text-red-text">
                    {ta("allergy", { list: focus.patient.allergies.join("، ") })}
                  </p>
                )}
                {focus.note && <p className="mt-3 text-[15px] text-ink-2">{focus.note}</p>}
                <div className="mt-5 flex flex-wrap gap-2">
                  <Link href={patientHref(focus.patient.id, { record: true, back: "/" })} className={primary}>
                    {t("doctor.openRecord")}
                  </Link>
                  {canFlow && focus.status === "arrived" && (
                    <FlowButton id={focus.id} kind="call_in" name={name(focus)} className={secondary} />
                  )}
                  {canFlow && focus.status === "in_session" && (
                    <FlowButton id={focus.id} kind="end_session" name={name(focus)} className={secondary} />
                  )}
                </div>
              </div>
            ) : (
              <p className="p-6 text-muted">
                {appointments.length === 0 ? t("emptyTitle") : t("doctor.finished")}
              </p>
            )}
          </Card>

          {finishedUnpaid.length > 0 && (
            <Card title={t("finishedUnpaid")} count={n(finishedUnpaid.length)}>
              <ul className="divide-y divide-line-soft">
                {finishedUnpaid.map((r) => (
                  <li key={r.patientId} className="flex min-h-14 flex-wrap items-center gap-3 px-5 py-2.5">
                    <span className="min-w-0 flex-1 text-[16px] font-medium">{r.name}</span>
                    <span className="num font-semibold text-amber-text">{formatMoney(r.fils, locale)}</span>
                    {r.canPrice && !canCollect && (
                      <PriceDialog patientId={r.patientId} triggerClassName={secondary} />
                    )}
                    {canCollect && (
                      <CollectDialog
                        patientId={r.patientId}
                        triggerClassName={`${action} bg-solid text-white hover:bg-solid-hover`}
                        label={t("actions.collect")}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {waitingRest.length > 0 && (
            <Card title={t("columns.waiting")} count={n(waitingRest.length)}>
              <ul className="divide-y divide-line-soft">
                {waitingRest.map((a) => (
                  <li key={a.id} className="flex min-h-14 items-center gap-3 px-5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <Link
                        href={patientHref(a.patient.id, { record: true, back: "/" })}
                        className="text-[16px] font-medium hover:underline"
                      >
                        {name(a)}
                      </Link>
                      <p className="text-[14px] text-muted">
                        {service(a)} · {wait(a)}
                      </p>
                    </div>
                    {canFlow && <FlowButton id={a.id} kind="call_in" name={name(a)} className={secondary} />}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="min-w-0 lg:col-span-5">
          <nav aria-label={t("lists")} className="mb-4 flex flex-wrap gap-1 border-b border-line">
            {(["coming", "reminders", "followups"] as const).map((k) => (
              <Link
                key={k}
                href={{ pathname: "/", query: { tab: k } }}
                aria-current={tab === k ? "page" : undefined}
                className={`-mb-px border-b-2 px-3 py-2.5 text-[15px] sm:px-4 ${tab === k ? "border-brand font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
              >
                {k === "coming" ? t("doctor.day") : k === "reminders" ? tr("title") : t("followups")}
                <span className="num ms-2 text-[13px] text-muted">
                  {n(k === "coming" ? counts.total : k === "reminders" ? reminderCount : followUpCount)}
                </span>
              </Link>
            ))}
          </nav>
          {tab === "followups" ? (
            followUps
          ) : tab === "reminders" ? (
            reminders
          ) : (
            <Card label={t("doctor.day")}>
              {day.length === 0 ? (
                focus || earlier.length ? null : (
                  <p className="px-5 py-6 text-[14px] text-muted">{t("emptyTitle")}</p>
                )
              ) : (
                renderList(day)
              )}
              {earlier.length > 0 && (
                <details>
                  <summary className="cursor-pointer p-4">
                    {t("earlierToday")} ({n(earlier.length)})
                  </summary>
                  {renderList(earlier)}
                </details>
              )}
            </Card>
          )}
        </div>
      </div>
    </Page>
  );
}
