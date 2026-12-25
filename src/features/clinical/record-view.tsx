import { BookNextButton } from "@/features/appointments/book-next";
import type { ReactNode } from "react";
import { Page } from "@/components/ui/page";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import {
  formatAge,
  formatDate,
  formatFileNo,
  formatMoney,
  formatNumber,
  formatPhone,
  formatTime,
} from "@/lib/format";
import { localToUtc } from "@/lib/tz";
import { BodyChart } from "@/features/body/body-chart";
import { PhotosTab } from "@/features/body/photos-tab";
import type { PhotoRow } from "@/features/body/photos";
import type { FindingEntry } from "@/features/body/state";
import { PrescriptionsTab } from "@/features/prescriptions/rx-tab";
import type { PrescriptionView } from "@/features/prescriptions/service";
import { ExercisesTab } from "@/features/exercises/exercises-tab";
import type { AssignmentView } from "@/features/exercises/service";
import { LabOrders, type LabOrderDto } from "@/features/dental/lab-orders";
import { DentalRecord } from "@/features/dental/dental-record";
import type { ConditionDto } from "@/features/dental/condition-list";
import type { ChartEntry } from "@/features/dental/state";
import { getPack } from "@/features/packs";
import { PlansTab } from "@/features/plans/plans-tab";
import type { PlanView } from "@/features/plans/service";
import { ProgressTab } from "@/features/measurements/progress-tab";
import type { Point } from "@/features/measurements/service";
import { FormsTab } from "@/features/forms/forms-tab";
import type { EntryRow } from "@/features/forms/service";
import type { FormTemplate } from "@/features/forms/template";
import { OpenFileButton } from "./open-file-button";
import { PriceDialog } from "@/features/billing/price-dialog";
import { ScrollRow } from "@/components/ui/scroll-row";
import { patientHref, type ReturnTo } from "@/lib/return-to";
import { NoteActions, NoteComposer, OrderForm, ReviewButton } from "./record-controls";
import { isOverdue } from "./rules";
import type { getRecord } from "./service";
import { UploadButton } from "./upload-button";
import { MoveFileSelect } from "@/features/files/move-file";
import { folderOf, type Folder } from "@/features/files/folders";
import { AddFold } from "@/components/ui/add-fold";
import { RecordOverview, type OverviewData } from "./record-overview";
import { FoldedList } from "@/components/ui/folded-list";
import type { RemovedEntry } from "@/features/records/removal";
import { RemoveEntryButton } from "@/features/records/remove-controls";
import { RemovedEntries } from "@/features/records/removed-entries";

type Record = NonNullable<Awaited<ReturnType<typeof getRecord>>>;
const secondary =
  "rounded-button border border-line-strong px-3 py-1.5 text-[14px] font-medium hover:bg-surface-2";

const TREATMENT_LEAD: { [pack: string]: string } = {
  physio: "exercises",
  dermatology: "photos",
  aesthetics: "photos",
};

export async function RecordView({
  record,
  tab,
  locale,
  memberId,
  canWrite,
  removal,
  folders,
  summary,
  canUpload,
  canBook,
  canSeeResults,
  forms,
  findings,
  photos,
  prescriptions,
  exercises,
  clinicName,
  chart,
  dentalExtra,
  plans,
  canChart,
  pack,
  progress,
  now,
  account = null,
  editButton = null,
  details = null,
  overview = null,
  startNew = false,
  back = null,
}: {
  record: Record;
  tab:
    | "overview"
    | "notes"
    | "tests"
    | "files"
    | "forms"
    | "progress"
    | "plan"
    | "dental"
    | "exercises"
    | "prescriptions"
    | "body"
    | "photos"
    | "account"
    | "details";
  /** The «الحساب» tab's content, for whoever may see the patient's money; null hides the tab. */
  account?: ReactNode;
  /** «تعديل» for whoever may edit the patient's details; null hides it. */
  editButton?: ReactNode;
  /** The «البيانات» tab's content (every patient detail, with the edit button); loaded only on that tab. */
  details?: ReactNode;
  /** «نظرة عامة», the first tab; loaded only on that tab. */
  overview?: OverviewData | null;
  /** Arrived from a «new …» button: the tab's entry form starts open. */
  startNew?: boolean;
  /** The screen the record was opened from; without it, the patients list. */
  back?: ReturnTo | null;
  locale: Locale;
  memberId: string;
  canWrite: boolean;
  /** Entries on this tab the viewer may remove (owner: all; others: their own), and the owner's removed list. */
  removal: { ids: string[]; removed: RemovedEntry[] };
  summary: {
    next: { at: Date; service: string } | null;
    last: { at: Date; service: string } | null;
    balanceFils: number | null;
    priceFils: number;
  };
  canUpload: boolean;
  /** May book appointments: shows «حجز الموعد القادم» under the next appointment. */
  canBook: boolean;
  canSeeResults: boolean;
  forms: { entries: EntryRow[]; templates: FormTemplate[] } | null;
  findings: (Omit<FindingEntry, "createdAt"> & { createdAt: string })[] | null;
  photos: PhotoRow[] | null;
  /** The clinic's file folders, in order (Files tab). */
  folders: Folder[] | null;
  prescriptions: PrescriptionView[] | null;
  exercises: { assignments: AssignmentView[]; library: { id: string; name: string }[] } | null;
  clinicName: string;
  chart: (Omit<ChartEntry, "createdAt"> & { createdAt: string })[] | null;
  /** X-rays per tooth and lab orders for the Teeth tab. */
  dentalExtra: {
    files: { id: string; tooth: string; name: string | null; createdAt: string }[];
    conditions: ConditionDto[];
    labs: LabOrderDto[];
    today: string;
  } | null;
  plans: PlanView[] | null;
  canChart: boolean;
  pack: string;
  progress: { series: { [key: string]: Point[] }; pack: string } | null;
  now: Date;
}) {
  const t = await getTranslations("Clinical");
  const folderName = (f: Pick<Folder, "preset" | "name">) =>
    f.name ?? t(`files.groups.${f.preset ?? "other"}`);
  const tp = await getTranslations("Patients");
  const { patient } = record;
  const alerts = patient.alerts;
  const hasAlerts = alerts.allergies.length + alerts.conditions.length + alerts.medications.length > 0;
  const base = patientHref(patient.id, { record: true, back: back?.href });
  // `back` stays in the address while moving between sections; `tab` comes last.
  const hrefOf = (key: string) => `${base}${base.includes("?") ? "&" : "?"}tab=${key}`;
  const hasPlans =
    getPack(pack).widgets.includes("treatment_plan") || (plans ?? overview?.plans ?? []).length > 0;
  const tabs = [
    ["notes", t("tabs.notes")],
    ["tests", t("tabs.tests")],
    ["forms", t("tabs.forms")],
    ["prescriptions", t("tabs.prescriptions")],
    ...(getPack(pack).widgets.includes("tooth_chart") ? ([["dental", t("tabs.dental")]] as const) : []),
    ...(getPack(pack).widgets.includes("exercises") ? ([["exercises", t("tabs.exercises")]] as const) : []),
    ...(getPack(pack).widgets.includes("body_chart") ? ([["body", t("tabs.body")]] as const) : []),
    ...(getPack(pack).widgets.includes("photo_series") ? ([["photos", t("tabs.photos")]] as const) : []),
    // Physiotherapy only (owner, 2026-12-04): the `measurements` widget.
    ...(getPack(pack).widgets.includes("measurements") ? ([["progress", t("tabs.progress")]] as const) : []),
    ...(hasPlans ? ([["plan", t("tabs.plan")]] as const) : []),
    ["files", t("tabs.files")],
    ["details", t("tabs.details")],
    ...(account ? ([["account", t("tabs.account")]] as const) : []),
  ] as const;
  // «العلاج» opens on what the specialty works in most.
  const lead = TREATMENT_LEAD[pack];
  const treatment = ["dental", "body", "exercises", "photos", "progress", "plan"];
  // Five groups instead of up to thirteen tabs, the group's tabs on a second, quieter row.
  const labels = new Map<string, string>(tabs);
  const groups = [
    { key: "overview", label: t("groups.overview"), tabs: ["overview"] },
    {
      key: "treatment",
      label: t("groups.treatment"),
      tabs: lead ? [lead, ...treatment.filter((k) => k !== lead)] : treatment,
    },
    { key: "notes", label: t("groups.notes"), tabs: ["notes", "forms"] },
    { key: "orders", label: t("groups.orders"), tabs: ["prescriptions", "tests", "files"] },
    { key: "info", label: t("groups.info"), tabs: ["details", "account"] },
  ]
    .map((g) => ({ ...g, tabs: g.tabs.filter((k) => k === "overview" || labels.has(k)) }))
    .filter((g) => g.tabs.length > 0);
  const group = groups.find((g) => g.tabs.includes(tab));
  const pendingTests = record.orders.filter(
    (o) => o.status === "requested" || o.status === "scheduled" || o.status === "result_uploaded",
  ).length;
  const orderPriority = (order: (typeof record.orders)[number]) =>
    isOverdue(order, now) ? 0 : order.status === "result_uploaded" ? 1 : order.status === "reviewed" ? 3 : 2;
  const ownDraft = (n: (typeof record.notes)[number]) => !n.signedAt && n.authorId === memberId;
  const fileById = new Map(record.files.map((f) => [f.id, f]));

  const removable = new Set(removal.ids);
  const firstLine = (text: string) => {
    const line = text.trim().split("\n")[0] ?? "";
    return line.length > 70 ? `${line.slice(0, 70)}…` : line;
  };

  return (
    <Page>
      <Link
        href={back?.href ?? "/patients"}
        className="inline-flex min-h-11 items-center text-[14px] text-muted hover:text-ink sm:min-h-0 print:hidden"
      >
        ‹ {t(`back.${back?.key ?? "patients"}`)}
      </Link>
      <header className="mt-1 flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h1 className="text-[22px] leading-tight font-semibold wrap-anywhere">
            {locale === "en" && patient.nameEn ? patient.nameEn : patient.nameAr}
          </h1>
          <p className="text-[14px] text-muted">
            {tp("fileNo")} <span className="num">{formatFileNo(patient.fileNo, locale)}</span>
            {patient.sex && <> · {tp(patient.sex)}</>}
            {patient.dob && <> · {formatAge(patient.dob, now, locale)}</>}
          </p>
          {patient.emergencyContact && (
            <details className="text-[14px] text-muted open:basis-full max-sm:basis-full">
              <summary className="cursor-pointer">{tp("emergency")}</summary>
              <span className="text-ink">
                {[patient.emergencyContact.name, patient.emergencyContact.relation]
                  .filter(Boolean)
                  .join(" · ")}
              </span>{" "}
              {patient.emergencyContact.phone && (
                <a
                  href={`tel:${patient.emergencyContact.phone}`}
                  dir="ltr"
                  className="num text-ink hover:underline"
                >
                  {formatPhone(patient.emergencyContact.phone)}
                </a>
              )}
            </details>
          )}
        </div>
        {editButton}
      </header>
      {hasAlerts && (
        <section aria-label={tp("alerts")} className="mt-2 rounded-card bg-red-bg px-4 py-2 text-[14px]">
          {alerts.allergies.length > 0 && (
            <p className="font-medium text-red-text">
              {tp("allergiesLabel")}: {alerts.allergies.join("، ")}
            </p>
          )}
          {(alerts.conditions.length > 0 || alerts.medications.length > 0) && (
            <p className="mt-0.5 text-ink-2">
              {[
                alerts.conditions.length ? `${tp("conditions")}: ${alerts.conditions.join("، ")}` : null,
                alerts.medications.length ? `${tp("medications")}: ${alerts.medications.join("، ")}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </section>
      )}

      <section
        aria-label={t("summary.label")}
        className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-card border border-line bg-surface px-4 py-1.5 text-[15px]"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 max-sm:basis-full">
          <p className="text-[13px] text-muted">{t("summary.next")}</p>
          <p className="num font-medium">
            {summary.next
              ? `${formatDate(summary.next.at, locale, { weekday: true, withYear: false })} · ${formatTime(summary.next.at, locale)}`
              : t("summary.none")}
          </p>
          {summary.next && <p className="truncate text-[14px] text-muted">{summary.next.service}</p>}
          {canBook && (
            <BookNextButton
              patient={{
                id: patient.id,
                nameAr: patient.nameAr,
                nameEn: patient.nameEn,
                phone: patient.phone,
                fileNo: patient.fileNo,
                allergies: alerts.allergies,
              }}
              className="inline-flex min-h-11 items-center text-[14px] font-medium text-brand hover:underline sm:min-h-8 print:hidden"
            />
          )}
        </div>
        {summary.priceFils > 0 && (
          <div className="flex items-center gap-3 print:hidden">
            {summary.balanceFils === null && (
              <p className="flex items-baseline gap-2">
                <span className="text-[13px] text-muted">{t("summary.ownUnpaid")}</span>
                <span className="num font-semibold text-amber-text">
                  {formatMoney(summary.priceFils, locale)}
                </span>
              </p>
            )}
            <PriceDialog
              patientId={patient.id}
              triggerClassName="min-h-11 rounded-button border border-line-strong px-4 font-medium hover:bg-surface-2"
            />
          </div>
        )}
        {summary.balanceFils !== null && (
          <div className="flex min-h-8 items-baseline gap-2">
            <p className="text-[13px] text-muted">{t("summary.balance")}</p>
            <p className={`num font-semibold ${summary.balanceFils > 0 ? "text-amber-text" : ""}`}>
              {labels.has("account") && summary.balanceFils > 0 ? (
                <Link className="underline" href={hrefOf("account")}>
                  {formatMoney(summary.balanceFils, locale)}
                </Link>
              ) : (
                formatMoney(summary.balanceFils, locale)
              )}
            </p>
          </div>
        )}
      </section>

      <div className="mt-4">
        <div className="min-w-0">
          <ScrollRow
            label={t("tabsLabel")}
            current={tab}
            className="-mx-4 mb-4 gap-2 px-4 md:hidden print:hidden"
          >
            {["overview", ...groups.flatMap((g) => g.tabs).filter((k) => k !== "overview")].map((k) => (
              <Link
                key={k}
                href={hrefOf(k)}
                aria-current={k === tab ? "page" : undefined}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control px-3.5 text-[15px] ${k === tab ? "bg-solid font-medium text-white" : "bg-surface-2 text-ink-2"}`}
              >
                {k === "overview" ? t("groups.overview") : labels.get(k)}
                {k === "tests" && pendingTests > 0 && (
                  <span className="num rounded-chip bg-amber-bg px-1.5 text-[13px] text-amber-text">
                    {formatNumber(pendingTests, locale)}
                  </span>
                )}
              </Link>
            ))}
          </ScrollRow>
          {/* The marked link names the open section to the eye; this names it to a screen reader. */}
          <h2 className="sr-only">{labels.get(tab) ?? t("groups.overview")}</h2>
          <nav
            aria-label={t("tabsLabel")}
            className="mb-5 hidden md:flex flex-wrap gap-x-1 border-b border-line [scrollbar-width:none]"
          >
            {groups.map((g) => (
              <Link
                key={g.key}
                href={hrefOf(g.tabs[0])}
                aria-current={g === group ? "page" : undefined}
                className={`-mb-px shrink-0 border-b-2 px-4 py-2.5 text-[15px] ${g === group ? "border-brand font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
              >
                {g.label}
                {g.key === "orders" && pendingTests > 0 && (
                  <span className="num ms-1.5 rounded-chip bg-amber-bg px-1.5 text-[13px] text-amber-text">
                    {formatNumber(pendingTests, locale)}
                  </span>
                )}
              </Link>
            ))}
          </nav>
          {group && group.tabs.length > 1 && (
            <nav aria-label={group.label} className="-mt-2 mb-5 hidden md:flex flex-wrap gap-2">
              {group.tabs.map((k) => (
                <Link
                  key={k}
                  href={hrefOf(k)}
                  aria-current={k === tab ? "page" : undefined}
                  className={`inline-flex min-h-9 items-center rounded-control px-3 text-[14px] ${k === tab ? "bg-solid text-white" : "bg-surface-2 text-muted hover:text-ink"}`}
                >
                  {labels.get(k)}
                </Link>
              ))}
            </nav>
          )}

          {/* An old link, or one from before the clinic changed its specialty. */}
          {tab !== "overview" && !labels.has(tab) && (
            <p className="text-muted">
              {t("noSection")}{" "}
              <Link href={hrefOf("overview")} className="text-brand underline">
                {t("groups.overview")}
              </Link>
            </p>
          )}
          {tab === "overview" && overview && (
            <RecordOverview
              record={record}
              data={overview}
              hrefOf={hrefOf}
              sections={new Set(labels.keys())}
              canWrite={canWrite}
              canSeeResults={canSeeResults}
              now={now}
              locale={locale}
            />
          )}

          {tab === "details" && (
            <>
              <p className="mb-3 text-muted">
                {t("summary.last")} · {summary.last ? formatDate(summary.last.at, locale) : t("summary.none")}
              </p>
              {details}
            </>
          )}

          {tab === "body" && findings && (
            <BodyChart
              patientId={patient.id}
              entries={findings}
              canWrite={canChart}
              removable={removal.ids}
            />
          )}

          {tab === "photos" && photos && (
            <PhotosTab
              patientId={patient.id}
              photos={photos}
              canUpload={canUpload}
              removable={removal.ids}
              pack={pack}
              locale={locale}
            />
          )}

          {tab === "prescriptions" && prescriptions && (
            <PrescriptionsTab
              patientId={patient.id}
              patientName={locale === "en" && patient.nameEn ? patient.nameEn : patient.nameAr}
              clinicName={clinicName}
              items={prescriptions}
              startNew={startNew}
              canWrite={canWrite}
              locale={locale}
            />
          )}

          {tab === "exercises" && exercises && (
            <ExercisesTab
              patientId={patient.id}
              patientName={locale === "en" && patient.nameEn ? patient.nameEn : patient.nameAr}
              clinicName={clinicName}
              assignments={exercises.assignments}
              library={exercises.library}
              canWrite={canChart}
              removable={removal.ids}
              locale={locale}
            />
          )}

          {tab === "dental" && chart && (
            <div className="flex flex-col gap-6">
              <DentalRecord
                patientId={patient.id}
                entries={chart}
                conditions={dentalExtra?.conditions ?? []}
                canWrite={canChart}
                removable={removal.ids}
                files={dentalExtra?.files}
              />
              {dentalExtra && (
                <LabOrders
                  patientId={patient.id}
                  orders={dentalExtra.labs}
                  canWrite={canChart}
                  removable={removal.ids}
                  today={dentalExtra.today}
                />
              )}
            </div>
          )}

          {tab === "plan" && plans && (
            <PlansTab
              patientId={patient.id}
              plans={plans}
              canWrite={canChart}
              removable={removal.ids}
              dental={pack === "dental"}
              patient={{
                id: patient.id,
                nameAr: patient.nameAr,
                nameEn: patient.nameEn,
                phone: patient.phone,
                fileNo: patient.fileNo,
                allergies: alerts.allergies,
              }}
              locale={locale}
            />
          )}

          {tab === "progress" && progress && (
            <ProgressTab
              patientId={patient.id}
              pack={progress.pack}
              series={progress.series}
              canWrite={canWrite}
              locale={locale}
            />
          )}

          {tab === "forms" && forms && (
            <FormsTab
              patientId={patient.id}
              forms={forms}
              sex={patient.sex}
              memberId={memberId}
              canWrite={canWrite}
              removable={removal.ids}
              locale={locale}
            />
          )}

          {tab === "notes" && (
            <section className="mt-5 flex flex-col gap-4">
              {canWrite && (
                <AddFold label={t("notes.new")} defaultOpen={startNew}>
                  <NoteComposer patientId={patient.id} />
                </AddFold>
              )}
              <FoldedList
                empty={<p className="text-muted">{t("notes.empty")}</p>}
                items={[...record.notes]
                  .sort((a, b) => Number(ownDraft(b)) - Number(ownDraft(a)))
                  .map((n, i) => ({
                    id: n.id,
                    type: "note",
                    title: firstLine(n.body),
                    meta: `${formatDate(localToUtc(n.visitDate, 12 * 60), locale)} · ${formatTime(n.createdAt, locale)} · ${n.authorName}`,
                    badges: (
                      <>
                        {n.amendsNoteId && (
                          <span className="rounded-chip bg-amber-bg px-2 text-[13px] text-amber-text">
                            {t("notes.amendment")}
                          </span>
                        )}
                        {!n.signedAt && (
                          <span className="rounded-chip bg-surface-2 px-2 text-[13px] text-muted">
                            {t("notes.draft")}
                          </span>
                        )}
                      </>
                    ),
                    open: i === 0 || (!n.signedAt && n.authorId === memberId),
                    body: (
                      <>
                        <p className="whitespace-pre-wrap text-[15px]">{n.body}</p>
                        <div className="mt-2 flex flex-wrap items-start gap-2">
                          <NoteActions
                            id={n.id}
                            body={n.body}
                            signed={Boolean(n.signedAt)}
                            isAuthor={n.authorId === memberId}
                            canWrite={canWrite}
                          />
                          {removable.has(n.id) && <RemoveEntryButton kind="note" id={n.id} />}
                        </div>
                      </>
                    ),
                  }))}
              />
            </section>
          )}

          {tab === "tests" && (
            <section className="mt-5 flex flex-col gap-5">
              {canWrite && (
                <AddFold label={t("orders.request")} defaultOpen={startNew}>
                  <OrderForm patientId={patient.id} />
                </AddFold>
              )}
              {!canSeeResults ? (
                <p className="text-muted">{t("orders.hidden")}</p>
              ) : record.orders.length === 0 ? (
                <p className="text-muted">{t("orders.empty")}</p>
              ) : (
                <FoldedList
                  types={[...new Set(record.orders.map((o) => o.type))].map((type) => ({
                    key: type,
                    label: t(`orders.types.${type}`),
                  }))}
                  items={[...record.orders]
                    .sort((a, b) => orderPriority(a) - orderPriority(b))
                    .map((o) => {
                      const overdue = isOverdue(o, now);
                      const open = o.status === "requested" || o.status === "scheduled";
                      return {
                        id: o.id,
                        type: o.type,
                        title: o.name,
                        open: open || o.status === "result_uploaded",
                        badges: (
                          <span
                            className={`rounded-chip px-2 text-[13px] ${overdue ? "bg-amber-bg font-medium text-amber-text" : "bg-surface-2 text-muted"}`}
                          >
                            {overdue ? t("orders.overdue") : t(`orders.status.${o.status}`)}
                          </span>
                        ),
                        meta: [
                          t(`orders.types.${o.type}`),
                          o.dueAt ? t("orders.dueOn", { date: formatDate(o.dueAt, locale) }) : null,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                        body: (
                          <div className="flex flex-wrap items-center gap-2">
                            {open && canUpload && (
                              <UploadButton
                                patientId={patient.id}
                                orderId={o.id}
                                kind="pdf"
                                label={t("orders.uploadResult")}
                                className={secondary}
                              />
                            )}
                            {o.resultFileId && fileById.has(o.resultFileId) && (
                              <OpenFileButton
                                fileId={o.resultFileId}
                                label={t("orders.viewResult")}
                                className={secondary}
                              />
                            )}
                            {o.status === "result_uploaded" && canWrite && (
                              <ReviewButton id={o.id}>{t("orders.markReviewed")}</ReviewButton>
                            )}
                            {removable.has(o.id) && <RemoveEntryButton kind="order" id={o.id} />}
                          </div>
                        ),
                      };
                    })}
                />
              )}
            </section>
          )}

          {tab === "account" && account && <section className="mt-5">{account}</section>}

          {tab === "files" && (
            <section className="mt-5 flex flex-col gap-5">
              {canWrite && (
                <AddFold label={t("files.uploadFile")}>
                  <UploadButton
                    patientId={patient.id}
                    kind="other"
                    label={t("files.chooseFile")}
                    className={secondary}
                    folders={(folders ?? [])
                      .filter((f) => !f.hidden)
                      .map((f) => ({ id: f.id, name: folderName(f), kind: f.preset ?? "other" }))}
                  />
                </AddFold>
              )}
              {record.files.length === 0 ? (
                <p className="text-muted">{t("files.empty")}</p>
              ) : (
                // One group per folder, in the clinic's order, newest first inside each. A hidden folder still shows the
                // files already in it.
                (folders ?? []).map((folder) => {
                  const group = record.files.filter((f) => folderOf(f, folders ?? []) === folder.id);
                  if (group.length === 0) return null;
                  return (
                    <div key={folder.id}>
                      <h3 className="mb-2 text-[15px] font-semibold">
                        {folderName(folder)}{" "}
                        <span className="num font-normal text-muted">
                          ({formatNumber(group.length, locale)})
                        </span>
                      </h3>
                      <ul className="divide-y divide-line-soft border-y border-line">
                        {group.map((f) => (
                          <li key={f.id} className="flex flex-wrap items-center gap-4 py-3">
                            <span className="flex-1">
                              <span className="block text-[15px] font-medium">
                                {f.originalName ?? t(`files.kinds.${f.kind}`)}
                              </span>
                              <span className="num block text-[13px] text-muted">
                                {f.uploadedAt ? formatDate(f.uploadedAt, locale) : ""} ·{" "}
                                {Math.max(1, Math.round(f.sizeBytes / 1024))} KB
                              </span>
                            </span>
                            {canWrite && (
                              <details>
                                <summary className="cursor-pointer text-sm text-brand">
                                  {t("files.moveTo")}
                                </summary>
                                <MoveFileSelect
                                  fileId={f.id}
                                  current={folder.id}
                                  folders={(folders ?? [])
                                    .filter((x) => !x.hidden || x.id === folder.id)
                                    .map((x) => ({ id: x.id, name: folderName(x), hidden: x.hidden }))}
                                />
                              </details>
                            )}
                            <OpenFileButton fileId={f.id} label={t("files.open")} className={secondary} />
                            {removable.has(f.id) && <RemoveEntryButton kind="file" id={f.id} />}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })
              )}
            </section>
          )}

          <RemovedEntries
            entries={removal.removed}
            locale={locale}
            labels={Object.fromEntries(
              (forms?.templates ?? []).map((x) => [x.key, locale === "en" ? x.titleEn : x.titleAr]),
            )}
          />
        </div>
      </div>
    </Page>
  );
}
