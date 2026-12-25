import { PageSkeleton } from "@/components/ui/page";
import { OldBalance } from "@/features/billing/old-balance";
import { PatientAccountView } from "@/features/billing/patient-account";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { listPatientAppointments } from "@/features/appointments/service";
import { patientAccount, patientBalance, priceableFils } from "@/features/billing/service";
import { getRecord, type Actor, clinicalAccess } from "@/features/clinical/service";
import { availableTemplates, listEntries } from "@/features/forms/service";
import { listSeries } from "@/features/measurements/service";
import { listPlans } from "@/features/plans/service";
import { dateKeyOf } from "@/lib/tz";
import { listChartEntries, listConditions, listLabOrders, listToothFiles } from "@/features/dental/service";
import { listAssignments, listLibrary } from "@/features/exercises/service";
import { listPrescriptions } from "@/features/prescriptions/service";
import { listFindings } from "@/features/body/service";
import { listPhotos } from "@/features/body/photos";
import { getPack } from "@/features/packs";
import type { PackConfig, WidgetKey } from "@/features/packs/types";
import { listPackages } from "@/features/packages/service";
import type { SpecialtyData } from "@/features/clinical/specialty-card";
import { safeReturn } from "@/lib/return-to";
import { RecordView } from "@/features/clinical/record-view";
import { listFolders } from "@/features/files/folders";
import { listRemoved, removableIds, type RemovableKind } from "@/features/records/removal";
import { StaffGate } from "@/features/staff/staff-gate";
import { PatientFormDialog } from "@/features/patients/patient-form";
import { toEditable } from "@/features/patients/patients-view";
import { PatientDetails } from "@/features/patients/patient-details";
import { listPractitioners } from "@/features/patients/service";
import { patients } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { withTenant, type Tx } from "@/server/db";
import { can, grantOf } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Clinical");
  return { title: t("title") };
}

export default function RecordPage({ params, searchParams }: PageProps<"/[locale]/patients/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Record params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** What the overview's first card needs for this clinic's specialty (record access is already checked). */
async function specialtyData(
  tx: Tx,
  actor: Actor,
  patientId: string,
  pack: PackConfig,
  seesChart: boolean,
): Promise<SpecialtyData> {
  const has = (widget: WidgetKey) => pack.widgets.includes(widget);
  const series = pack.measurements.length ? await listSeries(tx, actor, patientId) : {};
  return {
    packages: await listPackages(tx, patientId),
    readings: pack.measurements.map((key) => ({ key, points: series[key] ?? [] })),
    exercises: seesChart && has("exercises") ? await listAssignments(tx, actor, patientId) : null,
    photos: has("photo_series") ? await listPhotos(tx, actor, patientId) : null,
    findings: seesChart && has("body_chart") ? await listFindings(tx, actor, patientId) : null,
  };
}

async function Record({
  params,
  searchParams,
}: Pick<PageProps<"/[locale]/patients/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  const patientId = z.uuid().safeParse(id);
  if (!patientId.success) notFound();
  const {
    tab,
    new: startNew,
    back,
  } = z
    .object({
      back: z.string().optional().catch(undefined),
      new: z.literal("1").optional().catch(undefined),
      tab: z
        .enum([
          "overview",
          "notes",
          "tests",
          "files",
          "forms",
          "progress",
          "plan",
          "dental",
          "exercises",
          "prescriptions",
          "body",
          "photos",
          "account",
          "details",
        ])
        .catch("overview"),
    })
    .parse(await searchParams);

  return (
    // Receptionists and accountants have no clinical grant: they get the access message, never the record.
    <StaffGate active="patients" allowed={(ctx) => grantOf(ctx.member, "clinical.view_edit") !== undefined}>
      {async (ctx, locale) => {
        const actor: Actor = {
          clinicId: ctx.clinic.id,
          userId: ctx.user.id,
          memberId: ctx.member.id,
          role: ctx.member.role,
        };
        const pack = getPack(ctx.clinic.specialtyPack);
        const widgets = pack.widgets;
        const seesChart = can(ctx.member, "chart.view_edit", { mode: "read" });
        const t = await getTranslations("Clinical");
        const td = await getTranslations("PatientDetails");
        // The patient's money: whoever takes payments, or sees the full finance (owner, accountant).
        const seesAccount =
          can(ctx.member, "payments.collect", { mode: "read" }) ||
          grantOf(ctx.member, "finance.view")?.level === "full";
        // A doctor outside their own patients gets "no access" (not a 404), so they know why.
        const data = await withTenant(ctx.clinic.id, async (tx) => {
          if (!(await clinicalAccess(tx, actor, patientId.data, "read"))) return "forbidden" as const;
          const record = await getRecord(tx, actor, patientId.data);
          // Read-only sessions (lapsed clinic, view-only support) see no add or edit controls anywhere.
          const canWrite = !ctx.member.readOnly && (await clinicalAccess(tx, actor, patientId.data, "write"));
          return {
            record,
            canWrite,
            appts: can(ctx.member, "appointments.view_book", { ownedByMember: true })
              ? await listPatientAppointments(
                  tx,
                  {
                    clinicId: actor.clinicId,
                    userId: actor.userId,
                    memberId: actor.memberId,
                    role: actor.role,
                  },
                  patientId.data,
                  30,
                )
              : [],
            // Editing the patient's details from the record: the same form and checks as the patients panel.
            editing:
              can(ctx.member, "patients.manage", { mode: "write" }) && !ctx.member.readOnly
                ? {
                    row: (await tx.select().from(patients).where(eq(patients.id, patientId.data)))[0],
                    practitioners: await listPractitioners(tx),
                  }
                : null,
            // The «البيانات» tab: every detail, for anyone who can open the record (editing still needs the grant above).
            details:
              tab === "details"
                ? {
                    row: (await tx.select().from(patients).where(eq(patients.id, patientId.data)))[0],
                    practitioners: await listPractitioners(tx),
                  }
                : null,
            account:
              tab === "account" && seesAccount ? await patientAccount(tx, actor, patientId.data) : null,
            balance: can(ctx.member, "payments.collect", { mode: "write" })
              ? await patientBalance(tx, patientId.data)
              : null,
            priceFils: ctx.member.readOnly
              ? 0
              : await priceableFils(
                  tx,
                  { ...actor, discountLimitPct: ctx.member.discountLimitPct },
                  patientId.data,
                ),
            overview:
              tab === "overview"
                ? {
                    chart:
                      seesChart && widgets.includes("tooth_chart")
                        ? await listChartEntries(tx, actor, patientId.data)
                        : null,
                    plans: seesChart ? await listPlans(tx, actor, patientId.data) : null,
                    prescriptions: await listPrescriptions(tx, actor, patientId.data),
                    specialty: await specialtyData(tx, actor, patientId.data, pack, seesChart),
                  }
                : null,
            findings: tab === "body" ? await listFindings(tx, actor, patientId.data) : null,
            photos: tab === "photos" ? await listPhotos(tx, actor, patientId.data) : null,
            folders: tab === "files" ? await listFolders(tx, actor) : null,
            prescriptions:
              tab === "prescriptions" ? await listPrescriptions(tx, actor, patientId.data) : null,
            exercises:
              tab === "exercises"
                ? {
                    assignments: await listAssignments(tx, actor, patientId.data),
                    library: await listLibrary(tx, actor),
                  }
                : null,
            chart: tab === "dental" ? await listChartEntries(tx, actor, patientId.data) : null,
            toothFiles: tab === "dental" ? await listToothFiles(tx, actor, patientId.data) : null,
            labOrders: tab === "dental" ? await listLabOrders(tx, actor, patientId.data) : null,
            conditions: tab === "dental" ? await listConditions(tx, actor) : null,
            plans: tab === "plan" ? await listPlans(tx, actor, patientId.data) : null,
            series: tab === "progress" ? await listSeries(tx, actor, patientId.data) : null,
            forms:
              tab === "forms"
                ? {
                    entries: await listEntries(tx, actor, patientId.data),
                    templates: await availableTemplates(tx, ctx.clinic.id),
                  }
                : null,
          };
        });
        if (data === "forbidden") {
          return (
            <main className="mx-auto w-full max-w-3xl px-4 sm:px-8 py-16 text-center">
              <h1 className="text-[20px] font-semibold">{t("noAccess.title")}</h1>
              <p className="mt-1 text-muted">{t("noAccess.body")}</p>
            </main>
          );
        }
        if (!data.record) notFound();
        const record = data.record;
        // Which entries on this tab this person may remove, and (owner only) what was removed from it.
        const shown: [RemovableKind, string[]][] = [
          ["note", tab === "notes" ? record.notes.map((n) => n.id) : []],
          [
            "order",
            tab === "tests" ? record.orders.map((o) => o.id) : (data.labOrders ?? []).map((o) => o.id),
          ],
          ["file", tab === "files" ? record.files.map((f) => f.id) : (data.photos ?? []).map((p) => p.id)],
          ["form", (data.forms?.entries ?? []).map((e) => e.id)],
          ["body_finding", (data.findings ?? []).map((f) => f.id)],
          ["exercise", (data.exercises?.assignments ?? []).map((x) => x.id)],
          ["dental_finding", (data.chart ?? []).map((e) => e.id)],
          ["plan", (data.plans ?? []).map((p) => p.id)],
          ["plan_item", (data.plans ?? []).flatMap((p) => p.items.map((i) => i.id))],
        ];
        const REMOVED_KINDS: Record<typeof tab, RemovableKind[]> = {
          overview: [],
          notes: ["note"],
          tests: ["order"],
          files: ["file"],
          forms: ["form"],
          progress: ["measurement"],
          plan: ["plan", "plan_item"],
          dental: ["dental_finding", "order"],
          exercises: ["exercise"],
          prescriptions: [],
          body: ["body_finding"],
          photos: ["file"],
          account: [],
          details: [],
        };
        const removal = await withTenant(ctx.clinic.id, async (tx) => {
          const ids: string[] = [];
          for (const [kind, list] of shown)
            ids.push(...(await removableIds(tx, actor, kind, list, data.canWrite)));
          return { ids, removed: await listRemoved(tx, actor, patientId.data, REMOVED_KINDS[tab]) };
        });
        return (
          <RecordView
            startNew={startNew === "1"}
            back={safeReturn(back)}
            overview={data.overview}
            record={data.record}
            tab={tab}
            locale={locale}
            memberId={ctx.member.id}
            canWrite={data.canWrite}
            removal={removal}
            editButton={
              data.editing?.row ? (
                <PatientFormDialog
                  mode="edit"
                  patient={toEditable(data.editing.row)}
                  practitioners={data.editing.practitioners}
                  stayOnPage
                  triggerClassName="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
                />
              ) : null
            }
            details={
              data.details?.row ? (
                <PatientDetails
                  patient={data.details.row}
                  treatingName={
                    data.details.practitioners.find((p) => p.memberId === data.details!.row.treatingMemberId)
                      ?.name ?? null
                  }
                  editButton={
                    data.editing?.row ? (
                      <PatientFormDialog
                        mode="edit"
                        patient={toEditable(data.editing.row)}
                        practitioners={data.editing.practitioners}
                        stayOnPage
                        label={td("editAll")}
                        triggerClassName="rounded-button bg-solid px-4 py-2 font-medium text-white hover:bg-solid-hover"
                      />
                    ) : null
                  }
                  locale={locale}
                  now={new Date()}
                />
              ) : null
            }
            account={
              seesAccount ? (
                data.account ? (
                  <div className="flex flex-col items-start gap-4">
                    {can(ctx.member, "payments.collect", { mode: "write" }) && (
                      <OldBalance patientId={patientId.data} />
                    )}
                    <div className="self-stretch">
                      <PatientAccountView account={data.account} locale={locale} />
                    </div>
                  </div>
                ) : (
                  <span />
                )
              ) : null
            }
            summary={(() => {
              const now = new Date();
              const upcoming = data.appts
                .filter((a) => a.startsAt > now && (a.status === "booked" || a.status === "confirmed"))
                .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
              const last = data.appts.find((a) => a.status === "completed");
              return {
                next: upcoming ? { at: upcoming.startsAt, service: upcoming.serviceName } : null,
                last: last ? { at: last.startsAt, service: last.serviceName } : null,
                balanceFils: data.balance,
                priceFils: data.priceFils,
              };
            })()}
            forms={data.forms}
            findings={data.findings?.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })) ?? null}
            photos={data.photos}
            folders={data.folders}
            prescriptions={data.prescriptions}
            exercises={data.exercises}
            clinicName={locale === "en" && ctx.clinic.nameEn ? ctx.clinic.nameEn : ctx.clinic.nameAr}
            chart={data.chart?.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })) ?? null}
            dentalExtra={
              data.toothFiles && data.labOrders
                ? {
                    files: data.toothFiles.map((f) => ({ ...f, createdAt: f.createdAt.toISOString() })),
                    conditions: data.conditions ?? [],
                    labs: data.labOrders.map((o) => ({
                      id: o.id,
                      name: o.name,
                      labName: o.labName,
                      tooth: o.tooth,
                      dueAt: o.dueAt?.toISOString() ?? null,
                      sentOn: o.sentOn,
                      receivedOn: o.receivedOn,
                    })),
                    today: dateKeyOf(new Date()),
                  }
                : null
            }
            plans={data.plans}
            pack={ctx.clinic.specialtyPack}
            canChart={can(ctx.member, "chart.view_edit", { mode: "write" })}
            progress={data.series ? { series: data.series, pack: ctx.clinic.specialtyPack } : null}
            canUpload={can(ctx.member, "orders.results", { mode: "upload" })}
            canBook={can(ctx.member, "appointments.view_book", { mode: "write", ownedByMember: true })}
            canSeeResults={can(ctx.member, "orders.results", { mode: "read" })}
            now={new Date()}
          />
        );
      }}
    </StaffGate>
  );
}
