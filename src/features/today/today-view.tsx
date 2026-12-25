import { DaySummary } from "./day-summary";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import type { AppointmentView, PractitionerOption } from "@/features/appointments/service";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatNumber, formatTime } from "@/lib/format";
import { dateKeyOf } from "@/lib/tz";
import { WalkIn } from "@/features/appointments/walk-in";
import { patientHref } from "@/lib/return-to";
import { AutoRefresh } from "./auto-refresh";
import { BookNextButton } from "@/features/appointments/book-next";
import { CollectDialog } from "@/features/billing/collect-dialog";
import { ConfirmButton } from "./confirm-button";
import { FlowButton } from "./flow-button";
import { personalVisit, DEFAULT_AMBER_MIN, buildToday, waitingMinutes } from "./summary";

type Props = {
  personalId?: string;
  dateKey: string;
  now: Date;
  appointments: AppointmentView[];
  practitioners: PractitionerOption[];
  firstFree: { start: Date; practitionerId: string } | null;
  /** Which practitioners the signed-in member may run the flow for (own-scope roles: themselves). */
  canFlow: Record<string, boolean>;
  /** Patients with an unpaid balance (decides «للدفع»). */
  unpaid: ReadonlySet<string>;
  /** What the payment window will ask each of them for; empty for whoever doesn't take payments. */
  toPayFils: ReadonlyMap<string, number>;
  /** Collected today; null for roles that may not see money. */
  collected: number | null;
  canCollect: boolean;
  /** May register a visitor without an appointment (booking permission). */
  canWalkIn?: boolean;
  /** «تذكيرات للإرسال», a tab beside the coming list. */
  reminders?: ReactNode;
  /** Reminders still to send (the tab count). */
  reminderCount?: number;
  /** Online bookings waiting for approval, shown above the day's numbers. */
  approvals?: ReactNode;
  /** «متابعة»: thank-you messages for today's finished visits. */
  followUps?: ReactNode;
  followUpCount?: number;
  /** Which list the tabs show under the queue. */
  tab?: "coming" | "reminders" | "followups";
  /** May read patient records. */
  opensRecord?: boolean;
  locale: Locale;
};

const action = "inline-flex min-h-9 items-center rounded-button px-3.5 text-[14px] font-medium";
const primary = `${action} bg-brand text-white hover:bg-brand-hover`;
const secondary = `${action} border border-line-strong hover:bg-surface-2`;
const quiet = `${action} text-muted hover:bg-surface-2 hover:text-ink`;

export async function TodayView({
  personalId,
  dateKey,
  now,
  appointments,
  practitioners,
  firstFree,
  canFlow,
  unpaid,
  toPayFils,
  collected,
  canCollect,
  canWalkIn,
  reminders,
  reminderCount = 0,
  followUps,
  followUpCount = 0,
  approvals,
  tab = "coming",
  opensRecord = false,
  locale,
}: Props) {
  const t = await getTranslations("Today");
  const ta = await getTranslations("Appointments");
  const tr = await getTranslations("Reminders");
  const { columns, counts, longestWait } = buildToday(appointments, now, DEFAULT_AMBER_MIN, unpaid);
  const n = (v: number) => formatNumber(v, locale);
  const doctor = (id: string) => practitioners.find((p) => p.memberId === id)?.name ?? "";
  const name = (a: AppointmentView) =>
    locale === "en" && a.patient.nameEn ? a.patient.nameEn : a.patient.nameAr;
  const service = (a: AppointmentView) =>
    locale === "en" && a.service.nameEn ? a.service.nameEn : a.service.nameAr;
  const focus = personalVisit(columns, personalId, now);
  const next = columns.coming[0];
  const inQueue = columns.waiting.length + columns.withDoctor.length + columns.toPay.length;

  const waitingRow = (a: AppointmentView) => {
    const first = columns.waiting[0]?.id === a.id;
    const wait = waitingMinutes(a.arrivedAt, now);
    const amber = wait > DEFAULT_AMBER_MIN;
    return (
      <QueueRow
        opensRecord={opensRecord}
        key={a.id}
        a={a}
        name={name(a)}
        sub={`${service(a)} · ${personalId === a.practitionerId ? t("mine") : doctor(a.practitionerId)}`}
        status={
          <span className={`num ${amber ? "font-medium text-amber-text" : "text-muted"}`}>
            {t("waiting", { n: n(wait) })}
          </span>
        }
      >
        {canFlow[a.practitionerId] && (
          <FlowButton id={a.id} kind="call_in" name={name(a)} className={first ? primary : secondary} />
        )}
      </QueueRow>
    );
  };
  const withDoctorRow = (a: AppointmentView) => (
    <QueueRow
      opensRecord={opensRecord}
      key={a.id}
      a={a}
      name={name(a)}
      sub={`${service(a)} · ${personalId === a.practitionerId ? t("mine") : doctor(a.practitionerId)}`}
    >
      {canFlow[a.practitionerId] && (
        <FlowButton id={a.id} kind="end_session" name={name(a)} className={secondary} />
      )}
    </QueueRow>
  );
  const toPayRow = (a: AppointmentView) => (
    <QueueRow
      opensRecord={opensRecord}
      key={a.id}
      a={a}
      name={name(a)}
      sub={`${service(a)} · ${personalId === a.practitionerId ? t("mine") : doctor(a.practitionerId)}`}
    >
      {!canCollect && <span className="text-[14px] text-muted">{t("collectAtDesk")}</span>}
      {toPayFils.has(a.patient.id) && (
        <span className="num text-[16px] font-semibold">
          {formatMoney(toPayFils.get(a.patient.id)!, locale)}
        </span>
      )}
      {canWalkIn && <BookNextButton patient={a.patient} className={quiet} short />}
      {canCollect && (
        <CollectDialog
          patientId={a.patient.id}
          triggerClassName={`${action} bg-solid text-white hover:bg-solid-hover`}
          label={t("actions.collect")}
        />
      )}
    </QueueRow>
  );
  // Who is in the building right now, in the order the visit moves.
  const groups = [
    { key: "waiting", rows: columns.waiting, row: waitingRow },
    { key: "withDoctor", rows: columns.withDoctor, row: withDoctorRow },
    { key: "toPay", rows: columns.toPay, row: toPayRow },
  ] as const;
  const longestWaitNote = longestWait && (
    <span className={`num ${longestWait.amber ? "font-medium text-amber-text" : "text-muted"}`}>
      {t("longestWait")} {t("minutesShort", { n: n(longestWait.minutes) })}
    </span>
  );
  const firstFreeLabel = firstFree
    ? [
        dateKeyOf(firstFree.start) !== dateKey
          ? formatDate(firstFree.start, locale, { withYear: false })
          : null,
        formatTime(firstFree.start, locale),
      ]
        .filter(Boolean)
        .join(" · ")
    : t("noFree");
  const numbers: [string, string][] = [
    [t("firstFree"), firstFreeLabel],
    ...(collected !== null
      ? [[t("collectedToday"), formatMoney(collected, locale)] as [string, string]]
      : []),
  ];

  const lists = (
    <>
      <nav aria-label={t("lists")} className="flex flex-wrap gap-1 border-b border-line">
        {(["coming", "reminders", "followups"] as const).map((k) => (
          <Link
            key={k}
            href={{ pathname: "/", query: { tab: k } }}
            aria-current={tab === k ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2.5 text-[15px] sm:px-4 ${tab === k ? "border-brand font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {k === "coming" ? t("columns.coming") : k === "reminders" ? tr("title") : t("followups")}
            <span className="num ms-2 text-[13px] text-muted">
              {n(k === "coming" ? columns.coming.length : k === "reminders" ? reminderCount : followUpCount)}
            </span>
          </Link>
        ))}
      </nav>
      {tab === "followups" && followUps}
      {tab === "coming" && (
        <Card bodyClassName="">
          {columns.coming.length === 0 ? (
            <EmptyRow>{appointments.length === 0 ? t("emptyTitle") : t("columnEmpty")}</EmptyRow>
          ) : (
            <ul className="divide-y divide-line-soft">
              {columns.coming.map((a, i) => {
                const unconfirmed =
                  a.status === "booked" && a.startsAt.getTime() - now.getTime() < 24 * 3_600_000;
                return (
                  <li
                    key={a.id}
                    id={`visit-${a.id}`}
                    className="scroll-mt-24 grid min-h-16 grid-cols-[3.5rem_minmax(0,1fr)] sm:grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-3 hover:bg-surface-3"
                  >
                    <span className="num text-[16px] font-medium">{formatTime(a.startsAt, locale)}</span>
                    <div className="min-w-0">
                      <p className="flex items-center gap-2">
                        <Link
                          href={patientHref(a.patient.id, { back: "/" })}
                          className="truncate text-[16px] font-medium hover:underline max-sm:-my-2.5 max-sm:py-2.5"
                        >
                          {name(a)}
                        </Link>
                        {a.patient.allergies.length > 0 && (
                          <span className="shrink-0 rounded-chip bg-red-bg px-2 py-0.5 text-[13px] text-red-text">
                            {ta("allergyShort")}
                          </span>
                        )}
                      </p>
                      <p className="wrap-anywhere text-[14px] text-muted">
                        {service(a)}{" "}
                        {personalId === a.practitionerId
                          ? t("mine")
                          : practitioners.length > 1
                            ? doctor(a.practitionerId)
                            : null}
                        {unconfirmed && <span className="text-amber-text"> · {t("unconfirmed")}</span>}
                      </p>
                    </div>
                    {canFlow[a.practitionerId] && (
                      <div className="max-sm:col-span-2 flex items-center gap-2">
                        {a.status === "booked" && <ConfirmButton id={a.id} className={quiet} />}
                        {/* One filled action: the next visit. The rest stay outlined. */}
                        <FlowButton
                          id={a.id}
                          kind="arrive"
                          name={name(a)}
                          className={i === 0 ? primary : secondary}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}
      {tab === "reminders" && reminders}
    </>
  );
  const queueCard = (
    <Card title={t("queue")} count={n(inQueue)} aside={longestWaitNote}>
      {inQueue === 0 && <EmptyRow>{t("queueEmpty")}</EmptyRow>}
      {groups.map((g) => (
        <QueueGroup
          key={g.key}
          title={t(`columns.${g.key}`)}
          rows={g.rows}
          count={n(g.rows.length)}
          tint={g.key === "waiting"}
        >
          {g.row}
        </QueueGroup>
      ))}
    </Card>
  );
  const doctorsCard = (
    <Card title={t("doctorsNow")}>
      <ul className="divide-y divide-line-soft">
        {practitioners.map((p) => (
          <li key={p.memberId} className="flex min-h-12 items-baseline justify-between gap-3 px-5 py-3">
            <span className="text-[15px] font-medium">{p.name}</span>
            <span className="num text-end text-[14px] text-muted">
              {doctorStatus(
                appointments.filter((a) => a.practitionerId === p.memberId),
                now,
                locale,
                t,
              )}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );

  return (
    <Page>
      <AutoRefresh />
      <PageHeader
        title={t("title")}
        meta={formatDate(now, locale, { weekday: true })}
        actions={
          canWalkIn ? (
            <WalkIn className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2" />
          ) : undefined
        }
      />

      <DaySummary counts={counts} locale={locale} />
      {approvals && <div className="mb-4">{approvals}</div>}

      {/* One list to work down: who is here, then who is coming. The hour scale stays in the calendar. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-8">
          {focus && (tab === "coming" || !columns.coming.includes(focus)) && (
            <a
              href={`#visit-${focus.id}`}
              className="scroll-mt-24 rounded-card border border-line bg-surface p-4 font-medium hover:underline"
            >
              {t("mine")} · {formatTime(focus.startsAt, locale)} · {name(focus)} ·{" "}
              {ta(`status.${focus.status}`)}
              {focus.patient.allergies.length > 0 && (
                <span className="block text-red-text">
                  {ta("allergy", { list: focus.patient.allergies.join("، ") })}
                </span>
              )}
            </a>
          )}
          {next && tab === "coming" && (
            <a
              href={`#visit-${next.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-brand px-5 py-3 font-medium text-white transition-colors hover:bg-brand-hover"
            >
              <span>
                {t("nextArrival")}{" "}
                <strong className="num ms-2 text-xl">{formatTime(next.startsAt, locale)}</strong>
                <span className="ms-3 text-[16px]">{name(next)}</span>
              </span>
              <span className="text-sm">
                {service(next)} · {doctor(next.practitionerId)}{" "}
                <span
                  aria-hidden
                  className="ms-2 inline-grid size-7 place-items-center rounded-full bg-white/15 text-base"
                >
                  ↓
                </span>
              </span>
            </a>
          )}
          {inQueue ? queueCard : <p className="text-muted">{t("queueEmpty")}</p>}
          <div className="flex min-w-0 flex-col gap-4">{lists}</div>
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-5 lg:col-span-4">
          <Card title={t("summary")}>
            <dl className="divide-y divide-line-soft">
              {numbers.map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 px-5 py-3">
                  <dt className="text-[14px] text-muted">{k}</dt>
                  <dd className="num text-[18px] font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {practitioners.length > 1 && doctorsCard}
        </div>
      </div>
    </Page>
  );
}

/** One line about a doctor: who they are with now, or what is next. */
function doctorStatus(
  mine: AppointmentView[],
  now: Date,
  locale: Locale,
  t: Awaited<ReturnType<typeof getTranslations<"Today">>>,
): string {
  const current = mine.find((a) => a.status === "in_session");
  if (current)
    return t("nowWith", {
      name: locale === "en" && current.patient.nameEn ? current.patient.nameEn : current.patient.nameAr,
    });
  const next = mine.find(
    (a) => a.status === "arrived" || ((a.status === "booked" || a.status === "confirmed") && a.endsAt > now),
  );
  return next ? t("nextAt", { time: formatTime(next.startsAt, locale) }) : t("noMoreToday");
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-5 py-6 text-[14px] text-muted">{children}</p>;
}

/** One state in the queue: a quiet heading with a count, then its rows. Hidden when empty. */
function QueueGroup({
  title,
  rows,
  count,
  tint,
  children,
}: {
  title: string;
  rows: AppointmentView[];
  /** The number of rows, already formatted for the language. */
  count: string;
  tint?: boolean;
  children: (a: AppointmentView) => ReactNode;
}) {
  if (rows.length === 0) return null;
  return (
    <div className={`border-b border-line-soft last:border-b-0 ${tint ? "bg-amber-bg" : ""}`}>
      <h3 className="flex items-center gap-2 px-5 pt-4 text-[14px] font-medium text-muted">
        {title}
        <span className="num">{count}</span>
      </h3>
      <ul className="pb-2">{rows.map(children)}</ul>
    </div>
  );
}

function QueueRow({
  a,
  name,
  sub,
  status,
  opensRecord,
  children,
}: {
  a: AppointmentView;
  name: string;
  sub: string;
  status?: ReactNode;
  /** Whoever may read records goes straight there; the desk gets the side panel. */
  opensRecord: boolean;
  children?: ReactNode;
}) {
  return (
    <li id={`visit-${a.id}`} className="scroll-mt-24 flex flex-wrap min-h-14 items-center gap-3 px-5 py-2">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <Link
            href={patientHref(a.patient.id, { record: opensRecord, back: "/" })}
            className="truncate text-[16px] font-medium hover:underline max-sm:-my-2.5 max-sm:py-2.5"
          >
            {name}
          </Link>
          {a.patient.allergies.length > 0 && (
            <span
              className="size-2 shrink-0 rounded-full bg-red-fill"
              title={a.patient.allergies.join("، ")}
            />
          )}
        </p>
        <p className="text-[14px] text-muted">
          {sub}
          {status && <> · {status}</>}
        </p>
      </div>
      {children}
    </li>
  );
}
