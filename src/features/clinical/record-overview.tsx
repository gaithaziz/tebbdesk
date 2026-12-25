import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { ConditionTag } from "@/features/dental/dental-record";
import { conditionName, entryColour, groupByTooth, type ChartEntry } from "@/features/dental/state";
import type { PlanView } from "@/features/plans/service";
import type { PrescriptionView } from "@/features/prescriptions/service";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { localToUtc } from "@/lib/tz";
import { SpecialtyCard, type SpecialtyData } from "./specialty-card";
import { isOverdue } from "./rules";
import type { getRecord } from "./service";

type Record = NonNullable<Awaited<ReturnType<typeof getRecord>>>;

/** Everything the first tab needs. Null means the viewer may not see it or the specialty doesn't use it. */
export type OverviewData = {
  chart: ChartEntry[] | null;
  plans: PlanView[] | null;
  prescriptions: PrescriptionView[];
  specialty: SpecialtyData;
};

type Props = {
  record: Record;
  data: OverviewData;
  hrefOf: (tab: string) => string;
  sections: ReadonlySet<string>;
  canWrite: boolean;
  canSeeResults: boolean;
  now: Date;
  locale: Locale;
};

const link = "text-[14px] font-medium text-brand hover:underline";
const secondary =
  "inline-flex min-h-11 items-center rounded-button border border-line-strong px-4 font-medium hover:bg-surface-2";

async function NewEntryLinks({ hrefOf }: Pick<Props, "hrefOf">) {
  const t = await getTranslations("Clinical");
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Link
        href={`${hrefOf("notes")}&new=1`}
        className="inline-flex min-h-11 items-center rounded-button bg-brand px-4 font-medium text-white hover:bg-brand-hover"
      >
        {t("notes.new")}
      </Link>
      <Link href={`${hrefOf("prescriptions")}&new=1`} className={secondary}>
        {t("overview.newPrescription")}
      </Link>
      <Link href={`${hrefOf("tests")}&new=1`} className={secondary}>
        {t("orders.request")}
      </Link>
    </div>
  );
}

/** The record's first tab: what a doctor needs before saying hello, each block linking to its full tab. */
export async function RecordOverview({
  record,
  data,
  hrefOf,
  sections,
  canWrite,
  canSeeResults,
  now,
  locale,
}: Props) {
  const t = await getTranslations("Clinical");
  const td = await getTranslations("Dental");
  const all = (tab: string) => (
    <Link href={hrefOf(tab)} className={link}>
      {t("overview.all")}
    </Link>
  );
  const none = (text: string) => <p className="px-5 py-5 text-[14px] text-muted">{text}</p>;
  const notes = [...record.notes].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 1);
  const rx = data.prescriptions.find((p) => !p.voidedAt);
  const tests = record.orders.filter((o) => o.status !== "reviewed");
  const teeth = data.chart ? groupByTooth(data.chart) : [];
  const left = (data.plans ?? []).flatMap((p) =>
    p.items.filter((i) => i.status === "planned" || i.status === "booked"),
  );
  return (
    <div className="flex flex-col gap-4">
      {canWrite && <NewEntryLinks hrefOf={hrefOf} />}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          {/* The specialty first: what this clinic follows, then the last note. */}
          {data.chart && teeth.length > 0 && (
            <Card title={t("tabs.dental")} count={formatNumber(teeth.length, locale)} aside={all("dental")}>
              <ul className="divide-y divide-line-soft">
                {teeth.slice(0, 6).map((g) => (
                  <li key={g.key} className="flex flex-wrap items-baseline gap-x-3 px-5 py-2.5 text-[15px]">
                    <span className="num min-w-8 font-semibold">{g.tooth}</span>
                    <ConditionTag
                      colour={entryColour(g.entries[0])}
                      name={conditionName(g.entries[0], (k) => td(`conditions.${k}`))}
                    />
                    <span className="ms-auto text-[14px] text-muted">
                      {td(`statuses.${g.entries[0].status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <SpecialtyCard data={data.specialty} sections={sections} hrefOf={hrefOf} locale={locale} />
          <Card title={t("overview.lastNotes")} aside={all("notes")}>
            {notes.length === 0 ? (
              none(t("notes.empty"))
            ) : (
              <ul className="divide-y divide-line-soft">
                {notes.map((n) => (
                  <li key={n.id} className="px-5 py-3.5">
                    <p className="num text-[13px] text-muted">
                      {formatDate(localToUtc(n.visitDate, 12 * 60), locale)} · {n.authorName}
                      {!n.signedAt && ` · ${t("notes.draft")}`}
                    </p>
                    <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-[15px]">{n.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {data.plans && data.plans.length > 0 && (
            <Card
              title={t("overview.planLeft")}
              count={formatNumber(left.length, locale)}
              aside={all("plan")}
            >
              {left.length === 0 ? (
                none(t("overview.planDone"))
              ) : (
                <ul className="divide-y divide-line-soft">
                  {left.slice(0, 5).map((i) => (
                    <li key={i.id} className="flex items-baseline gap-3 px-5 py-2.5 text-[15px]">
                      <span className="min-w-0 flex-1">
                        {i.description}
                        {i.tooth && <span className="num text-muted"> · {i.tooth}</span>}
                      </span>
                      <span className="num text-[14px] text-muted">
                        {i.appointmentStartsAt
                          ? formatDate(i.appointmentStartsAt, locale, { withYear: false })
                          : formatMoney(i.priceFils, locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {rx && (
            <Card title={t("overview.lastPrescription")} aside={all("prescriptions")}>
              <div className="px-5 py-3.5">
                <p className="num text-[13px] text-muted">
                  {formatDate(localToUtc(rx.date, 12 * 60), locale)} · {rx.authorName}
                </p>
                <ul className="mt-1 text-[15px]">
                  {rx.items.map((i, n) => (
                    <li key={n}>
                      <span className="font-medium" dir="auto">
                        {i.drug}
                      </span>{" "}
                      <span className="text-muted">{[i.dose, i.frequency].filter(Boolean).join(" · ")}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          )}
          {canSeeResults && tests.length > 0 && (
            <Card
              title={t("overview.openTests")}
              count={formatNumber(tests.length, locale)}
              aside={all("tests")}
            >
              <ul className="divide-y divide-line-soft">
                {tests.slice(0, 5).map((o) => (
                  <li key={o.id} className="flex items-baseline gap-3 px-5 py-2.5 text-[15px]">
                    <span className="min-w-0 flex-1">{o.name}</span>
                    <span
                      className={`text-[14px] ${isOverdue(o, now) ? "font-medium text-amber-text" : "text-muted"}`}
                    >
                      {isOverdue(o, now) ? t("orders.overdue") : t(`orders.status.${o.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
