import { PageSkeleton } from "@/components/ui/page";
import { Link } from "@/i18n/navigation";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { pendingOrdersForUpload } from "@/features/clinical/service";
import { listPatientAppointments } from "@/features/appointments/service";
import { listOpenInvoices, patientAccount, patientBalance } from "@/features/billing/service";
import { PatientAccountView } from "@/features/billing/patient-account";
import { MeasurementSummary } from "@/features/measurements/panel-summary";
import { readingTrend } from "@/features/measurements/service";
import { clinicalAccess } from "@/features/clinical/service";
import { DentalSummary } from "@/features/dental/summary";
import { listChartEntries } from "@/features/dental/service";
import { nextPlannedItem } from "@/features/plans/service";
import { getPack } from "@/features/packs";
import { pendingBundles } from "@/features/bundles/service";
import { OldBalance } from "@/features/billing/old-balance";
import { PackagesSection } from "@/features/packages/packages-section";
import { listPackages } from "@/features/packages/service";
import { eq } from "drizzle-orm";
import { services } from "@/server/db/schema";
import { PatientList, PatientPanel } from "@/features/patients/patients-view";
import {
  listPatients,
  patientListExtras,
  listPractitioners,
  openPatient,
  ForbiddenError,
  type Actor,
} from "@/features/patients/service";
import { AccessMessage, StaffShell } from "@/features/staff/staff-shell";
import { redirect } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { patientHref, safeReturn } from "@/lib/return-to";
import { withTenant } from "@/server/db";
import { can, grantOf } from "@/server/permissions/can";
import { getStaffContext } from "@/server/session";
import { getHostTarget } from "@/server/tenant";

export async function generateMetadata() {
  const t = await getTranslations("Patients");
  return { title: t("title") };
}

export default function PatientsPage({ searchParams }: PageProps<"/[locale]/patients">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Patients searchParams={searchParams} />
    </Suspense>
  );
}

const param = z.object({
  q: z.string().max(100).catch(""),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
  p: z.uuid().optional().catch(undefined),
  doctor: z.uuid().optional().catch(undefined),
  back: z.string().optional().catch(undefined),
});

async function Patients({ searchParams }: { searchParams: PageProps<"/[locale]/patients">["searchParams"] }) {
  const locale = (await getLocale()) as Locale;
  const target = await getHostTarget();
  if (target.kind !== "clinic") notFound();

  const ctx = await getStaffContext();
  switch (ctx.kind) {
    case "no_clinic":
      notFound();
    case "signed_out":
      return redirect({ href: "/login", locale });
    case "must_change_password":
      return redirect({ href: "/account/password", locale });
    case "needs_two_factor":
      return redirect({ href: "/account/security", locale });
    case "not_member":
    case "clinic_closed":
      return <AccessMessage reason={ctx.kind} />;
  }

  // Server-side permission check; the menu hides the link too, but that is only UX.
  if (!can(ctx.member, "patients.manage")) {
    const t = await getTranslations("Patients");
    return (
      <StaffShell ctx={ctx} locale={locale} active="patients">
        <main className="mx-auto w-full max-w-3xl px-4 sm:px-8 py-16 text-center">
          <h1 className="text-[20px] font-semibold">{t("noAccess.title")}</h1>
          <p className="mt-1 text-muted">{t("noAccess.body")}</p>
        </main>
      </StaffShell>
    );
  }

  const { q, page, p, doctor, back } = param.parse(await searchParams);
  const actor: Actor = {
    clinicId: ctx.clinic.id,
    userId: ctx.user.id,
    memberId: ctx.member.id,
    role: ctx.member.role,
    discountLimitPct: ctx.member.discountLimitPct,
  };

  const apptActor = {
    clinicId: actor.clinicId,
    userId: actor.userId,
    memberId: actor.memberId,
    role: actor.role,
  };
  const clinicalActor = {
    clinicId: actor.clinicId,
    userId: actor.userId,
    memberId: actor.memberId,
    role: actor.role,
  };
  let data;
  try {
    data = await withTenant(ctx.clinic.id, async (tx) => {
      const list = await listPatients(tx, actor, { q, page, doctor });
      return {
        list,
        extras: await patientListExtras(
          tx,
          actor,
          list.rows.map((r) => r.id),
        ),
        practitioners: await listPractitioners(tx),
        open: p ? await openPatient(tx, actor, p) : null,
        balance: p ? await patientBalance(tx, p) : 0,
        account:
          p &&
          (can(ctx.member, "payments.collect", { mode: "read" }) ||
            grantOf(ctx.member, "finance.view")?.level === "full")
            ? await patientAccount(tx, actor, p)
            : null,
        appointments:
          p && can(ctx.member, "appointments.view_book", { ownedByMember: true })
            ? await listPatientAppointments(tx, apptActor, p)
            : [],
        openInvoices:
          p && can(ctx.member, "settings.manage", { mode: "read" })
            ? await listOpenInvoices(tx, actor, p)
            : [],
        pending: p && grantOf(ctx.member, "orders.results") ? await pendingOrdersForUpload(tx, actor, p) : [],
        dental:
          p && ctx.clinic.specialtyPack === "dental" && can(ctx.member, "chart.view_edit")
            ? { entries: await listChartEntries(tx, actor, p), next: await nextPlannedItem(tx, actor, p) }
            : null,
        measure:
          p &&
          getPack(ctx.clinic.specialtyPack).summary === "measurement" &&
          getPack(ctx.clinic.specialtyPack).measurements[0] &&
          (await clinicalAccess(tx, clinicalActor, p, "read"))
            ? {
                key: getPack(ctx.clinic.specialtyPack).measurements[0],
                trend: await readingTrend(tx, p, getPack(ctx.clinic.specialtyPack).measurements[0]),
              }
            : null,
        packages: p ? await listPackages(tx, p) : [],
        pendingBundles: p ? await pendingBundles(tx, p) : [],
        sellable: p
          ? await tx
              .select({ id: services.id, name: services.nameAr, priceFils: services.priceFils })
              .from(services)
              .where(eq(services.active, true))
              .orderBy(services.nameAr)
          : [],
      };
    });
  } catch (error) {
    if (error instanceof ForbiddenError) notFound();
    throw error;
  }
  const { list, open, balance, pending, openInvoices, account, appointments: patientAppointments } = data;
  // Every specialty can sell courses; dental has its own treatment plan instead (docs/DOMAIN.md › Plans).
  const showPackages =
    data.packages.length > 0 || data.pendingBundles.length > 0 || ctx.clinic.specialtyPack !== "dental";
  const closeParams = new URLSearchParams();
  if (q) closeParams.set("q", q);
  if (page > 1) closeParams.set("page", String(page));
  if (doctor) closeParams.set("doctor", doctor);
  const me = data.practitioners.some((x) => x.memberId === ctx.member.id) ? ctx.member.id : undefined;
  const closeHref = safeReturn(back)?.href ?? (closeParams.size ? `/patients?${closeParams}` : "/patients");

  return (
    <StaffShell ctx={ctx} locale={locale} active="patients" ownSearch>
      <PatientList
        canCreate={can(ctx.member, "patients.manage", { mode: "write" })}
        rows={list.rows}
        extras={data.extras}
        q={q}
        page={list.page}
        hasNext={list.hasNext}
        locale={locale}
        practitioners={data.practitioners}
        doctor={doctor}
        me={me}
      />
      {open && (
        <PatientPanel
          patient={open}
          member={ctx.member}
          balanceFils={balance}
          appointments={patientAppointments}
          openInvoices={openInvoices}
          account={account ? <PatientAccountView account={account} locale={locale} /> : null}
          pendingOrders={pending}
          closeHref={closeHref}
          practitioners={data.practitioners}
          extra={
            open ? (
              <>
                {data.measure ? (
                  <Link
                    className="block hover:bg-surface-3"
                    href={patientHref(open.id, { record: true, back: closeHref })}
                  >
                    <MeasurementSummary
                      measureKey={data.measure.key}
                      trend={data.measure.trend}
                      locale={locale}
                    />
                  </Link>
                ) : data.dental ? (
                  <Link
                    className="block hover:bg-surface-3"
                    href={`${patientHref(open.id, { record: true, back: closeHref })}${closeHref === "/patients" ? "?" : "&"}tab=dental`}
                  >
                    <DentalSummary entries={data.dental.entries} next={data.dental.next} />
                  </Link>
                ) : null}
                {showPackages && (
                  <PackagesSection
                    patientId={open.id}
                    packages={data.packages}
                    services={data.sellable}
                    canSell={can(ctx.member, "payments.collect", { mode: "write" })}
                    canEnd={can(ctx.member, "payments.delete", { mode: "write" })}
                    pending={data.pendingBundles}
                    locale={locale}
                  />
                )}
                {can(ctx.member, "payments.collect", { mode: "write" }) && (
                  <div className="border-b border-line px-6 py-3">
                    <OldBalance key={open.id} patientId={open.id} />
                  </div>
                )}
              </>
            ) : null
          }
          locale={locale}
        />
      )}
    </StaffShell>
  );
}
