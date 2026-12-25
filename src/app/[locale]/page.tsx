import { LanguageSwitch } from "@/components/language-switch";
import { PageSkeleton } from "@/components/ui/page";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { ClinicsView } from "@/features/admin/clinics-view";
import { listClinics } from "@/features/admin/service";
import { platformDb } from "@/server/db/platform";
import { Suspense } from "react";
import {
  amountsToPay,
  collectedOn,
  patientBalance,
  patientsToPay,
  priceableFils,
} from "@/features/billing/service";
import { getBookingOptions, firstFreeSlot, listDay, type Actor } from "@/features/appointments/service";
import { AdminGate } from "@/features/admin/admin-gate";
import { setupProgress } from "@/features/settings/clinic";
import { Link } from "@/i18n/navigation";
import { StaffGate } from "@/features/staff/staff-gate";
import { DoctorToday } from "@/features/today/doctor-today";
import { TodayView } from "@/features/today/today-view";
import { PendingApprovals } from "@/features/booking/approvals";
import { pendingApprovals } from "@/features/booking/service";
import { FollowUps } from "@/features/reminders/follow-up-view";
import { listFollowUps } from "@/features/reminders/follow-up";
import { RemindersToSend } from "@/features/reminders/reminders-view";
import { ensureReminders, listReminders, manualListDay } from "@/features/reminders/service";
import { dateKeyOf, dayBounds } from "@/lib/tz";
import { redirect } from "@/i18n/navigation";
import { withTenant } from "@/server/db";
import { can, grantOf } from "@/server/permissions/can";
import { ClinicFinder } from "@/features/auth/clinic-finder";
import { getEnv } from "@/server/env";
import { getHostTarget } from "@/server/tenant";

export default function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; show?: string }>;
}) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Home searchParams={searchParams} />
    </Suspense>
  );
}

async function Home({ searchParams }: { searchParams: Promise<{ tab?: string; show?: string }> }) {
  const sp = await searchParams;
  const target = await getHostTarget();
  // An unknown address (an IP, a mistyped domain) gets the same clinic finder, so "home" always leads somewhere.
  if (target.kind === "root" || target.kind === "unknown") return <Landing />;
  if (target.kind === "admin") return <AdminHome archived={sp.show === "archived"} />;
  if (target.kind !== "clinic") notFound();

  return (
    <StaffGate
      active="today"
      allowed={(ctx) =>
        can(ctx.member, "appointments.view_book", { ownedByMember: true }) ||
        can(ctx.member, "cashbox.manage")
      }
    >
      {async (ctx, locale) => {
        // The accountant has no appointments screen: their home is the cash box.
        if (!can(ctx.member, "appointments.view_book", { ownedByMember: true })) {
          return redirect({ href: "/cashbox", locale });
        }
        const now = new Date();
        const dateKey = dateKeyOf(now);
        const actor: Actor = {
          clinicId: ctx.clinic.id,
          userId: ctx.user.id,
          memberId: ctx.member.id,
          role: ctx.member.role,
        };
        const data = await withTenant(ctx.clinic.id, async (tx) => ({
          options: await getBookingOptions(tx, actor),
          appointments: (await listDay(tx, actor, dateKey)).filter((a) => !a.pendingApproval),
          firstFree: await firstFreeSlot(tx, actor, now),
        }));
        const billing = await withTenant(ctx.clinic.id, async (tx) => ({
          unpaid: await patientsToPay(
            tx,
            [...new Set(data.appointments.map((a) => a.patient.id))],
            dayBounds(dateKey).start,
          ),
          // Only for whoever takes the payment: the others see that the desk collects it.
          toPayFils: can(ctx.member, "payments.collect", { mode: "write" })
            ? await amountsToPay(
                tx,
                data.appointments
                  .filter((a) => a.status === "completed" && !a.checkedOutAt)
                  .map((a) => a.patient.id),
                dayBounds(dateKey).start,
              )
            : new Map<string, number>(),
          collected: await collectedOn(
            tx,
            { ...actor, discountLimitPct: ctx.member.discountLimitPct },
            dateKey,
          ),
        }));
        // Tomorrow's reminders (manual mode). Built here as well as by the daily job, so the list is
        // right even if the job hasn't run; idempotent.
        // Support and read-only sessions can't send, so they don't build or see the list.
        const reminderRows =
          ctx.support || !can(ctx.member, "appointments.view_book", { mode: "write", ownedByMember: true })
            ? []
            : await withTenant(ctx.clinic.id, async (tx) => {
                const day = await manualListDay(tx, ctx.clinic.id, dateKey);
                if (!day) return [];
                await ensureReminders(tx, ctx.clinic.id, day);
                return listReminders(tx, actor, day);
              });
        // Today's finished visits, for the thank-you message. Same sessions as reminders.
        const followUpRows =
          ctx.support || !can(ctx.member, "appointments.view_book", { mode: "write", ownedByMember: true })
            ? []
            : await withTenant(ctx.clinic.id, (tx) => listFollowUps(tx, actor, dateKey));
        // Online bookings waiting for a yes or no (only roles that can book see them).
        const approvals = can(ctx.member, "appointments.view_book", { ownedByMember: true })
          ? await withTenant(ctx.clinic.id, (tx) => pendingApprovals(tx, actor))
          : [];
        const canFlow: Record<string, boolean> = {};
        for (const p of data.options.practitioners) {
          canFlow[p.memberId] = can(ctx.member, "appointments.view_book", {
            mode: "write",
            ownedByMember: p.memberId === ctx.member.id,
          });
        }
        const setup = can(ctx.member, "settings.manage", { mode: "write" })
          ? await withTenant(ctx.clinic.id, (tx) => setupProgress(tx, actor))
          : null;
        const showSetup =
          setup &&
          (!setup.hasPractitioner ||
            setup.steps.some((s) => !s.done && (s.key === "hours" || s.key === "services")));
        const todayLabels = await getTranslations("Today");
        // A doctor sees only their own patients, so they get their own screen rather than the desk's.
        const ownOnly = grantOf(ctx.member, "appointments.view_book")?.level === "own";
        const tab = sp.tab === "reminders" || sp.tab === "followups" ? sp.tab : ("coming" as const);
        // The doctor's finished visits that nobody has paid yet: where they set the price, and collect it too when the
        // clinic lets the doctor role take payments (a clinic with no reception).
        const canCollect = can(ctx.member, "payments.collect", { mode: "write" });
        const finishedUnpaid =
          ownOnly && !ctx.member.readOnly
            ? await withTenant(ctx.clinic.id, async (tx) => {
                const rows: { patientId: string; name: string; fils: number; canPrice: boolean }[] = [];
                const done = data.appointments.filter(
                  (a) => a.status === "completed" && billing.unpaid.has(a.patient.id),
                );
                for (const { patient } of done) {
                  if (rows.some((r) => r.patientId === patient.id)) continue;
                  const price = { ...actor, discountLimitPct: ctx.member.discountLimitPct };
                  const priceable = await priceableFils(tx, price, patient.id);
                  const fils = canCollect ? await patientBalance(tx, patient.id) : priceable;
                  const name = locale === "en" && patient.nameEn ? patient.nameEn : patient.nameAr;
                  if (fils > 0) rows.push({ patientId: patient.id, name, fils, canPrice: priceable > 0 });
                }
                return rows;
              })
            : [];
        const reminderCount = reminderRows.filter((r) => r.status === "pending_manual").length;
        const approvalsCard = approvals.length > 0 && (
          <PendingApprovals
            canDecide={can(ctx.member, "appointments.view_book", { mode: "write", ownedByMember: true })}
            rows={approvals.map((r) => ({ ...r, startsAt: r.startsAt.toISOString() }))}
          />
        );
        const remindersCard = <RemindersToSend rows={reminderRows} locale={locale} />;
        const followUpsCard = <FollowUps rows={followUpRows} />;
        const followUpCount = followUpRows.filter((r) => !r.sent).length;
        return (
          <>
            {showSetup && (
              <div className="mx-auto w-full max-w-7xl px-4 pt-6 sm:px-8 sm:pt-8">
                <Link className="text-brand underline" href="/settings/setup">
                  {todayLabels("resumeSetup")}
                </Link>
              </div>
            )}
            {ownOnly ? (
              <DoctorToday
                now={now}
                appointments={data.appointments}
                canFlow={canFlow[ctx.member.id] ?? false}
                finishedUnpaid={finishedUnpaid}
                canCollect={canCollect}
                approvals={approvalsCard}
                reminders={remindersCard}
                reminderCount={reminderCount}
                followUps={followUpsCard}
                followUpCount={followUpCount}
                tab={tab}
                locale={locale}
              />
            ) : (
              <TodayView
                personalId={
                  !ctx.support && data.options.practitioners.some((p) => p.memberId === ctx.member.id)
                    ? ctx.member.id
                    : undefined
                }
                opensRecord={grantOf(ctx.member, "clinical.view_edit") !== undefined}
                dateKey={dateKey}
                now={now}
                appointments={data.appointments}
                practitioners={data.options.practitioners}
                firstFree={data.firstFree}
                canFlow={canFlow}
                approvals={approvalsCard}
                tab={tab}
                reminderCount={reminderCount}
                followUps={followUpsCard}
                followUpCount={followUpCount}
                reminders={remindersCard}
                unpaid={billing.unpaid}
                toPayFils={billing.toPayFils}
                collected={billing.collected}
                canCollect={can(ctx.member, "payments.collect", { mode: "write" })}
                canWalkIn={can(ctx.member, "appointments.view_book", {
                  mode: "write",
                  ownedByMember: true,
                })}
                locale={locale}
              />
            )}
          </>
        );
      }}
    </StaffGate>
  );
}

async function Landing() {
  const t = await getTranslations("App");
  const baseDomain = getEnv().APP_BASE_DOMAIN;
  const protocol = process.env.NODE_ENV === "production" ? "https" : "http";
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center gap-1 px-4">
      <LanguageSwitch className="absolute end-4 top-4 inline-flex h-10 items-center px-2 text-[14px] text-ink-2 hover:text-ink" />
      <span className="inline-flex size-12 items-center justify-center rounded-button bg-brand text-xl font-semibold text-white">
        ط
      </span>
      <h1 className="mt-3 text-[22px] font-semibold">{t("name")}</h1>
      <p className="text-muted">{t("tagline")}</p>
      <ClinicFinder baseDomain={baseDomain} protocol={protocol} />
      {process.env.NODE_ENV !== "production" && (
        <p className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[14px] text-muted">
          <span>{t("find.dev")}:</span>
          <a className="text-brand hover:underline" href={`${protocol}://smile.${baseDomain}/login`}>
            {t("find.demoClinic")}
          </a>
          <a className="text-brand hover:underline" href={`${protocol}://admin.${baseDomain}/login`}>
            {t("find.demoAdmin")}
          </a>
        </p>
      )}
    </main>
  );
}

/** The console's home: every clinic with its status, seats, storage and renewal. */
async function AdminHome({ archived }: { archived: boolean }) {
  const locale = (await getLocale()) as Locale;
  return (
    <AdminGate>
      {async () => <ClinicsView rows={await listClinics(platformDb())} locale={locale} archived={archived} />}
    </AdminGate>
  );
}
