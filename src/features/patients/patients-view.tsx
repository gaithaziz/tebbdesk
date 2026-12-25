import { SearchShortcut } from "./quick-search";
import { ListSearch } from "./list-search";
import { PanelShell } from "./panel-shell";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { Page, PageHeader } from "@/components/ui/page";
import { Link } from "@/i18n/navigation";
import { isOverdue } from "@/features/clinical/rules";
import { UploadButton } from "@/features/clinical/upload-button";
import { VoidInvoiceButton } from "@/features/billing/void-button";
import { OpenAppointment } from "@/features/appointments/open-appointment";
import type { PatientAppointment } from "@/features/appointments/service";
import { FlowButton } from "@/features/today/flow-button";
import { patientHref } from "@/lib/return-to";
import { dateKeyOf } from "@/lib/tz";
import { BookNextButton } from "@/features/appointments/book-next";
import { CollectDialog } from "@/features/billing/collect-dialog";
import {
  formatAge,
  formatDate,
  formatFileNo,
  formatMoney,
  formatNumber,
  formatPhone,
  formatTime,
} from "@/lib/format";
import type { Locale } from "@/i18n/routing";
import type { patients } from "@/server/db/schema";
import { can, type MemberForPermissions } from "@/server/permissions/can";

import { VerifyOnlinePatient } from "@/features/booking/approvals";
import { DeletePatientButton } from "./delete-button";
import type { PatientListExtra } from "./service";
import { PatientFormDialog, type EditablePatient, type PractitionerChoice } from "./patient-form";

type PatientRow = typeof patients.$inferSelect;

const primaryButton = "rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover";

export function toEditable(p: PatientRow): EditablePatient {
  return {
    id: p.id,
    nameAr: p.nameAr,
    nameEn: p.nameEn,
    phoneDisplay: formatPhone(p.phone),
    sex: p.sex,
    dob: p.dob,
    allergies: p.alerts.allergies,
    conditions: p.alerts.conditions,
    medications: p.alerts.medications,
    whatsappOptIn: p.whatsappOptIn,
    treatingMemberId: p.treatingMemberId,
    insurance: p.insurance,
    emergency: p.emergencyContact
      ? {
          ...p.emergencyContact,
          phone: p.emergencyContact.phone ? formatPhone(p.emergencyContact.phone) : "",
        }
      : null,
  };
}

function hrefFor(q: string, page: number, open?: string, doctor?: string) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (doctor) params.set("doctor", doctor);
  if (page > 1) params.set("page", String(page));
  if (open) params.set("p", open);
  const qs = params.toString();
  return qs ? `/patients?${qs}` : "/patients";
}

export async function PatientList({
  canCreate,
  rows,
  extras,
  q,
  page,
  hasNext,
  locale,
  practitioners,
  doctor,
  me,
}: {
  canCreate: boolean;
  rows: PatientRow[];
  extras: Map<string, PatientListExtra>;
  q: string;
  page: number;
  hasNext: boolean;
  locale: Locale;
  practitioners: PractitionerChoice[];
  /** The doctor whose patients are shown, or undefined for everyone. */
  doctor?: string;
  /** The viewer's member id when they are one of the practitioners (they get "My patients" first). */
  me?: string;
}) {
  const t = await getTranslations("Patients");
  const nameOf = new Map(practitioners.map((p) => [p.memberId, p.name]));
  // Filter chips: everyone, my patients (for a doctor), then each other doctor. Only useful with a doctor to pick.
  const chips: { key: string; label: string; doctor?: string }[] =
    practitioners.length === 0 || (practitioners.length === 1 && !me)
      ? []
      : [
          { key: "all", label: t("filterAll") },
          ...(me ? [{ key: me, label: t("filterMine"), doctor: me }] : []),
          ...practitioners
            .filter((p) => p.memberId !== me)
            .map((p) => ({ key: p.memberId, label: p.name, doctor: p.memberId })),
        ];
  // Roles that don't handle money have no balance column at all.
  const money = [...extras.values()].some((e) => e.balanceFils !== null);
  const cols = money
    ? "sm:grid-cols-[4rem_minmax(0,1fr)_8.5rem] xl:grid-cols-[4rem_minmax(0,1fr)_6.5rem_8rem_7rem_8.5rem]"
    : "sm:grid-cols-[4rem_minmax(0,1fr)_8.5rem] xl:grid-cols-[4rem_minmax(0,1fr)_6.5rem_8rem_8.5rem]";
  const looksLikePhone = /^[\d٠-٩\s+]{6,}$/.test(q);
  return (
    <Page narrow="xl">
      <PageHeader
        title={t("title")}
        actions={
          <>
            <SearchShortcut selector='form[role="search"] input[type="search"]' />
            <ListSearch q={q} doctor={doctor} placeholder={t("searchPlaceholder")} label={t("searchLabel")} />
            {canCreate && (
              <PatientFormDialog
                mode="create"
                triggerClassName={primaryButton}
                initialPhone={looksLikePhone ? q : undefined}
                practitioners={practitioners}
                defaultTreating={me}
              />
            )}
          </>
        }
      />

      {chips.length > 0 && (
        <nav aria-label={t("filterLabel")} className="mb-4 flex flex-wrap gap-2">
          {chips.map((c) => {
            const current = (c.doctor ?? "") === (doctor ?? "");
            return (
              <Link
                key={c.key}
                href={hrefFor(q, 1, undefined, c.doctor)}
                aria-current={current ? "page" : undefined}
                className={`inline-flex h-11 items-center rounded-chip border px-3 text-[14px] sm:h-9 ${
                  current
                    ? "border-solid bg-solid font-medium text-white"
                    : "border-line-strong text-ink-2 hover:bg-surface-2"
                }`}
              >
                {c.label}
              </Link>
            );
          })}
        </nav>
      )}

      {rows.length === 0 ? (
        <div className="mt-16 text-center">
          <h2 className="text-[18px] font-semibold">{q ? t("noResults.title") : t("empty.title")}</h2>
          <p className="mt-1 text-muted">{q ? t("noResults.body") : t("empty.body")}</p>
          {canCreate && q && looksLikePhone && (
            <div className="mt-4 flex justify-center">
              <PatientFormDialog
                mode="create"
                triggerClassName={primaryButton}
                initialPhone={q}
                practitioners={practitioners}
                defaultTreating={me}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-card border border-line bg-surface">
          {/* Column headings only where there are columns (tablet and up). */}
          <div
            aria-hidden
            className={`hidden gap-x-4 border-b border-line px-4 py-2.5 text-[13px] text-muted sm:grid ${cols}`}
          >
            <span>{t("fileNo")}</span>
            <span>{t("nameCol")}</span>
            <span className="max-xl:hidden">{t("lastVisit")}</span>
            <span className="max-xl:hidden">{t("nextVisit")}</span>
            {money && <span className="max-xl:hidden">{t("balance")}</span>}
            <span className="text-end">{t("phone")}</span>
          </div>
          <ul className="divide-y divide-line-soft">
            {rows.map((p) => {
              const x = extras.get(p.id);
              const next =
                x?.next &&
                `${formatDate(x.next, locale, { withYear: false })} · ${formatTime(x.next, locale)}`;
              return (
                <li key={p.id}>
                  <Link
                    href={hrefFor(q, page, p.id, doctor)}
                    scroll={false}
                    className={`flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 hover:bg-surface-3 sm:grid ${cols}`}
                  >
                    <span className="num text-[14px] text-muted sm:order-none">
                      {formatFileNo(p.fileNo, locale)}
                    </span>
                    <span className="flex min-w-0 flex-1 basis-40 items-center gap-2 sm:basis-auto">
                      <span className="truncate text-[16px] font-medium">
                        {locale === "en" && p.nameEn ? p.nameEn : p.nameAr}
                      </span>
                      {p.treatingMemberId && nameOf.has(p.treatingMemberId) && !doctor && (
                        <span className="hidden shrink-0 truncate text-[13px] text-muted md:inline">
                          {nameOf.get(p.treatingMemberId)}
                        </span>
                      )}
                      {p.alerts.allergies.length > 0 && (
                        <span className="max-w-[40%] shrink-0 truncate rounded-chip bg-red-bg px-2 py-0.5 text-[13px] text-red-text">
                          {t("allergyChip", { list: p.alerts.allergies.join("، ") })}
                        </span>
                      )}
                    </span>
                    <span className="num text-[14px] text-ink-2 max-xl:hidden">
                      {x?.last ? formatDate(x.last, locale) : <span className="text-faint">—</span>}
                    </span>
                    <span className="num text-[14px] text-ink-2 max-xl:hidden">
                      {next ?? <span className="text-faint">—</span>}
                    </span>
                    {money && (
                      <span className="num text-[14px] max-xl:hidden">
                        {x?.balanceFils ? (
                          <span className="font-medium text-amber-text">
                            {formatMoney(x.balanceFils, locale)}
                          </span>
                        ) : (
                          <span className="text-faint">—</span>
                        )}
                      </span>
                    )}
                    <span dir="ltr" className="num text-start text-[15px] text-ink-2 sm:text-end">
                      {formatPhone(p.phone)}
                    </span>
                    {/* No room for columns: only what is there, on a line of its own. */}
                    {(next || Boolean(x?.balanceFils)) && (
                      <span className="num basis-full text-[13px] text-muted sm:col-span-2 sm:col-start-2 xl:hidden">
                        {next && `${t("nextVisit")}: ${next}`}
                        {next && Boolean(x?.balanceFils) && " · "}
                        {Boolean(x?.balanceFils) && (
                          <span className="text-amber-text">
                            {t("owes", { amount: formatMoney(x!.balanceFils!, locale) })}
                          </span>
                        )}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
          {(page > 1 || hasNext) && (
            <nav
              aria-label={t("pagination")}
              className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[14px]"
            >
              {page > 1 ? (
                <Link
                  href={hrefFor(q, page - 1, undefined, doctor)}
                  className="inline-flex min-h-11 items-center px-2 text-muted hover:text-ink sm:min-h-8"
                >
                  {t("prev")}
                </Link>
              ) : (
                <span />
              )}
              <span className="num text-muted">{formatNumber(page, locale)}</span>
              {hasNext ? (
                <Link
                  href={hrefFor(q, page + 1, undefined, doctor)}
                  className="inline-flex min-h-11 items-center px-2 text-muted hover:text-ink sm:min-h-8"
                >
                  {t("next")}
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </div>
      )}
    </Page>
  );
}

/** Quick view slid in from the end side (docs/DESIGN.md › Layout, PLAN.md §7 › Patient side panel). */
export async function PatientPanel({
  patient,
  member,
  balanceFils,
  appointments,
  openInvoices,
  pendingOrders,
  closeHref,
  extra,
  account = null,
  locale,
  practitioners = [],
}: {
  practitioners?: PractitionerChoice[];
  patient: PatientRow;
  member: MemberForPermissions;
  balanceFils: number;
  appointments: PatientAppointment[];
  openInvoices: { id: string; number: number; outstandingFils: number }[];
  pendingOrders: { id: string; name: string; dueAt: Date | null; status: string }[];
  /** Where closing leads: the screen the panel was opened from. */
  closeHref: string;
  /** Specialty blocks (packages…) chosen by the clinic's pack, rendered under the balance. */
  extra?: ReactNode;
  /** The patient's payments and what is owed (PatientAccountView), folded; null when this person may not see it. */
  account?: ReactNode;
  locale: Locale;
}) {
  const t = await getTranslations("Patients");
  const tb = await getTranslations("Billing");
  const ta = await getTranslations("Account");
  const tAppt = await getTranslations("Appointments");
  const tc = await getTranslations("Clinical");

  const canEdit = can(member, "patients.manage", { mode: "write" });
  const canDelete = can(member, "settings.manage", { mode: "write" });
  const clinical = can(member, "clinical.view_edit", { ownedByMember: true });
  const alerts = patient.alerts;
  const hasAlerts = alerts.allergies.length + alerts.conditions.length + alerts.medications.length > 0;
  const phoneDigits = patient.phone.replace(/\D/g, "");
  const now = new Date();
  const upcoming = appointments.filter((a) => a.startsAt >= now).reverse();
  const past = appointments.filter((a) => a.startsAt < now);
  const today = dateKeyOf(now);
  // The visit to act on: the one with the doctor, else the one waiting, else the next one today.
  const FLOW = {
    in_session: "end_session",
    arrived: "call_in",
    confirmed: "arrive",
    booked: "arrive",
  } as const;
  const onDay = appointments.filter((a) => !a.pendingApproval && dateKeyOf(a.startsAt) === today).reverse();
  const visit = (Object.keys(FLOW) as (keyof typeof FLOW)[])
    .slice(0, 2)
    .map((status) => onDay.find((a) => a.status === status))
    .concat(onDay.find((a) => a.status === "confirmed" || a.status === "booked"))
    .find(Boolean);
  const may = (key: "appointments.view_book" | "appointments.move_cancel", practitionerId: string) =>
    can(member, key, { mode: "write", ownedByMember: practitionerId === member.id });
  const patientName = locale === "en" && patient.nameEn ? patient.nameEn : patient.nameAr;
  const appointmentRow = (a: PatientAppointment) => (
    <li key={a.id}>
      <OpenAppointment
        id={a.id}
        canManage={may("appointments.move_cancel", a.practitionerId)}
        canConfirm={may("appointments.view_book", a.practitionerId)}
        className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-4 rounded-control px-2 py-2.5 text-start hover:bg-surface-2"
      >
        <span className="num w-16 shrink-0 text-[14px] leading-tight">
          <span className="block">{formatDate(a.startsAt, locale, { withYear: false })}</span>
          <span className="block text-muted">{formatTime(a.startsAt, locale)}</span>
        </span>
        <span className="min-w-0 flex-1 text-[15px] leading-tight">
          <span className="block truncate">{a.serviceName}</span>
          <span className="block truncate text-[14px] text-muted">{a.doctorName}</span>
        </span>
        <span
          className={`shrink-0 rounded-chip px-2 py-0.5 text-[13px] ${a.status === "no_show" ? "bg-red-bg text-red-text" : "bg-surface-2 text-muted"}`}
        >
          {a.pendingApproval ? tAppt("pendingApproval") : tAppt(`status.${a.status}`)}
        </span>
      </OpenAppointment>
    </li>
  );
  const treatingName = practitioners.find((p) => p.memberId === patient.treatingMemberId)?.name;

  return (
    <PanelShell closeHref={closeHref} labelledBy="patient-panel-title">
      <div className="flex items-start gap-3 border-b border-line px-6 py-5">
        <div className="flex-1">
          <p className="text-[13px] text-muted">
            {t("fileNo")} <span className="num">{formatFileNo(patient.fileNo, locale)}</span>
          </p>
          <h2 id="patient-panel-title" className="mt-0.5 text-[22px] font-semibold leading-tight">
            {patientName}
          </h2>
          <p className="mt-1 text-[14px] text-muted">
            {[
              patient.sex ? t(patient.sex) : null,
              patient.dob ? formatAge(patient.dob, new Date(), locale) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span dir="ltr" className="num text-[16px]">
              {formatPhone(patient.phone)}
            </span>
            <a
              href={`tel:${patient.phone}`}
              className="inline-flex min-h-11 items-center rounded-control border border-line-strong px-3 text-[14px] hover:bg-surface-2 sm:min-h-9 sm:px-2.5"
            >
              {t("call")}
            </a>
            {patient.whatsappOptIn && (
              <a
                href={`https://wa.me/${phoneDigits}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center rounded-control border border-wa-line bg-wa-bg px-3 text-[14px] text-wa-text sm:min-h-9 sm:px-2.5"
              >
                {t("whatsapp")}
              </a>
            )}
            {can(member, "appointments.view_book", { mode: "write", ownedByMember: true }) && (
              <BookNextButton
                patient={{
                  id: patient.id,
                  nameAr: patient.nameAr,
                  nameEn: patient.nameEn,
                  phone: patient.phone,
                  fileNo: patient.fileNo,
                  allergies: alerts.allergies,
                }}
                className="inline-flex min-h-11 items-center rounded-control border border-line-strong px-3 text-[14px] hover:bg-surface-2 sm:min-h-9 sm:px-2.5 font-medium"
              />
            )}
          </div>
          {canEdit && patient.source === "online" && !patient.onlineVerifiedAt && (
            <VerifyOnlinePatient patientId={patient.id} />
          )}
        </div>
        {clinical && (
          <Link
            href={patientHref(patient.id, { record: true, back: closeHref })}
            className="inline-flex min-h-11 items-center rounded-control px-2 text-[14px] text-brand hover:bg-surface-2 sm:min-h-8"
          >
            {t("openRecord")}
          </Link>
        )}
        <Link
          href={closeHref}
          scroll={!closeHref.startsWith("/patients")}
          aria-label={t("close")}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-[20px] text-muted hover:bg-surface-2 hover:text-ink sm:size-8"
        >
          ×
        </Link>
      </div>

      {hasAlerts && (
        <section aria-label={t("alerts")} className="border-b border-line bg-red-bg px-6 py-3 text-[14px]">
          {alerts.allergies.length > 0 && (
            <p className="font-medium text-red-text">
              {t("allergiesLabel")}: {alerts.allergies.join("، ")}
            </p>
          )}
          {(alerts.conditions.length > 0 || alerts.medications.length > 0) && (
            <p className="mt-0.5 text-ink-2">
              {[
                alerts.conditions.length ? `${t("conditions")}: ${alerts.conditions.join("، ")}` : null,
                alerts.medications.length ? `${t("medications")}: ${alerts.medications.join("، ")}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </section>
      )}

      {visit && (
        <section
          aria-label={t("todayVisit")}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-6 py-4"
        >
          <div className="min-w-0 flex-1 basis-40">
            <h3 className="text-[14px] font-semibold text-muted">{t("todayVisit")}</h3>
            <p className="mt-0.5 text-[15px]">
              <span className="num font-medium">{formatTime(visit.startsAt, locale)}</span> ·{" "}
              {visit.serviceName}
            </p>
            <p className="text-[14px] text-muted">
              {visit.doctorName} · {tAppt(`status.${visit.status}`)}
            </p>
          </div>
          {may("appointments.view_book", visit.practitionerId) && (
            <FlowButton
              key={visit.status}
              id={visit.id}
              kind={FLOW[visit.status as keyof typeof FLOW]}
              name={patientName}
              className="inline-flex min-h-11 items-center rounded-button bg-brand px-4 font-medium text-white hover:bg-brand-hover"
            />
          )}
        </section>
      )}

      {pendingOrders.length > 0 && (
        <section aria-label={tc("orders.waiting")} className="border-b border-line px-6 py-4">
          <h3 className="text-[14px] font-semibold text-muted">{tc("orders.waiting")}</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {pendingOrders.map((o) => {
              const overdue = isOverdue({ status: o.status as "requested", dueAt: o.dueAt }, new Date());
              return (
                <li key={o.id} className="flex items-center gap-3">
                  <span className={`flex-1 text-[15px] ${overdue ? "text-amber-text" : ""}`}>
                    {o.name}
                    {overdue && <span className="ms-2 text-[13px]">{tc("orders.overdue")}</span>}
                  </span>
                  {can(member, "orders.results", { mode: "upload" }) && (
                    <UploadButton
                      patientId={patient.id}
                      orderId={o.id}
                      kind="pdf"
                      label={tc("orders.uploadResult")}
                      className="rounded-button border border-line-strong px-3 py-1.5 text-[14px] font-medium hover:bg-surface-2"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {balanceFils > 0 && (
        <section
          aria-label={tb("balanceOwed")}
          className="flex items-center gap-3 border-b border-line px-6 py-4"
        >
          <div className="flex-1">
            <p className="text-[13px] text-muted">{tb("balanceOwed")}</p>
            <p className="num text-[20px] font-semibold text-amber-text">
              {formatMoney(balanceFils, locale)}
            </p>
          </div>
          {can(member, "payments.collect", { mode: "write" }) && (
            <CollectDialog
              patientId={patient.id}
              triggerClassName="rounded-button bg-solid px-4 py-2 font-medium text-white hover:bg-solid-hover"
            />
          )}
        </section>
      )}
      {extra}
      {account && (
        <details className="group border-b border-line">
          <summary className="flex cursor-pointer list-none items-center justify-between px-6 py-3 text-[14px] font-semibold text-muted hover:bg-surface-2">
            {ta("open")}
            <span aria-hidden className="transition-transform group-open:rotate-180">
              ⌄
            </span>
          </summary>
          <div className="px-6 pb-5">{account}</div>
        </details>
      )}
      {openInvoices.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-line px-6 py-3">
          {openInvoices.map((inv) => (
            <VoidInvoiceButton
              key={inv.id}
              id={inv.id}
              number={inv.number}
              outstandingFils={inv.outstandingFils}
            />
          ))}
        </div>
      )}

      <section className="border-b border-line px-6 py-4">
        <h3 className="text-[14px] font-semibold text-muted">{t("appointments")}</h3>
        {appointments.length === 0 ? (
          <p className="mt-1.5 text-muted">{t("appointmentsEmpty")}</p>
        ) : (
          <>
            {upcoming.length > 0 && (
              <ul className="mt-2 divide-y divide-line-soft">{upcoming.map(appointmentRow)}</ul>
            )}
            {past.length > 0 && (
              <details>
                <summary className="cursor-pointer py-2">
                  {t("olderVisits")} · {formatNumber(past.length, locale)}
                </summary>
                <ul className="divide-y divide-line-soft">{past.map(appointmentRow)}</ul>
              </details>
            )}
          </>
        )}
      </section>

      {(patient.nameEn || patient.dob || treatingName) && (
        <details className="border-b border-line px-6 py-4 text-[14px] text-muted">
          <summary className="cursor-pointer">{t("optionalProfile")}</summary>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            {treatingName && (
              <>
                <dt>{t("treating")}</dt>
                <dd className="text-ink">{treatingName}</dd>
              </>
            )}
            {patient.nameEn && (
              <>
                <dt>{t("nameEn")}</dt>
                <dd dir="ltr" className="text-start text-ink">
                  {patient.nameEn}
                </dd>
              </>
            )}
            {patient.dob && (
              <>
                <dt>{t("dob")}</dt>
                <dd className="num text-ink">{formatDate(new Date(`${patient.dob}T12:00:00Z`), locale)}</dd>
              </>
            )}
          </dl>
        </details>
      )}

      <footer className="mt-auto flex flex-col gap-3 px-6 pt-4 pb-[max(var(--safe-bottom),1rem)]">
        {canEdit && (
          <PatientFormDialog
            mode="edit"
            patient={toEditable(patient)}
            practitioners={practitioners}
            triggerClassName="self-start rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
          />
        )}
        {canDelete && (
          <details>
            <summary className="cursor-pointer py-2">{t("manageFile")}</summary>
            <DeletePatientButton id={patient.id} />
          </details>
        )}
      </footer>
    </PanelShell>
  );
}
