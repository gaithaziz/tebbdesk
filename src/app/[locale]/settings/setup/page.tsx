import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { BundleFormDialog } from "@/features/bundles/bundle-form";
import { listBundles } from "@/features/bundles/service";
import { BookingSettingsForm } from "@/features/booking/booking-settings-form";
import { getBookingAdmin } from "@/features/booking/service";
import { ClinicForm } from "@/features/settings/clinic-form";
import { getIdentity, setupProgress } from "@/features/settings/clinic";
import { HoursEditor } from "@/features/settings/hours-editor";
import { getBranchHours, listServices } from "@/features/settings/service";
import { ServiceFormDialog } from "@/features/settings/service-form";
import { StaffGate } from "@/features/staff/staff-gate";
import { AddMemberForm } from "@/features/team/team-view";
import { listTeam } from "@/features/team/service";
import { Link } from "@/i18n/navigation";
import { clinicOrigin } from "@/lib/host";
import { formatMoney, formatNumber } from "@/lib/format";
import { withTenant } from "@/server/db";
import { emailAvailable } from "@/server/email";
import { getEnv } from "@/server/env";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Settings.wizard");
  return { title: t("title") };
}

const STEP_KEYS = ["identity", "hours", "services", "bundles", "team", "booking"] as const;
type StepKey = (typeof STEP_KEYS)[number];

/**
 * Guided setup (docs/MVP-COMPLETION-PLAN.md › M1.5): the steps of the Today checklist, one at a time, each with the
 * same form as its settings page. Every step can be skipped; only missing operational prerequisites appear on Today.
 */
export default function SetupWizardPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx, locale) => {
          const t = await getTranslations("Settings.wizard");
          const ts = await getTranslations("Settings.setup.steps");
          const sp = await searchParams;
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
            discountLimitPct: ctx.member.discountLimitPct,
          };
          const { steps, coreDone, hasPractitioner } = await withTenant(ctx.clinic.id, (tx) =>
            setupProgress(tx, actor),
          );
          const wanted = Number(sp.step);
          const firstOpen = steps.slice(0, 3).findIndex((s) => !s.done);
          const index =
            Number.isInteger(wanted) && wanted >= 1 && wanted <= STEP_KEYS.length
              ? wanted - 1
              : firstOpen < 0
                ? 3
                : firstOpen;
          const key: StepKey = STEP_KEYS[index];
          const last = index === STEP_KEYS.length - 1;
          const step = (n: number) => ({ pathname: "/settings/setup" as const, query: { step: String(n) } });

          let body: React.ReactNode;
          if (key === "identity") {
            const initial = await withTenant(ctx.clinic.id, (tx) => getIdentity(tx, actor));
            body = <ClinicForm initial={initial} />;
          } else if (key === "hours") {
            const branch = await withTenant(ctx.clinic.id, (tx) => getBranchHours(tx, actor));
            body = branch ? (
              <HoursEditor initial={branch.hours} />
            ) : (
              <p className="text-muted">{t("noBranch")}</p>
            );
          } else if (key === "services") {
            const rows = await withTenant(ctx.clinic.id, (tx) => listServices(tx, actor));
            body = (
              <div className="flex flex-col gap-4">
                {rows.length > 0 && (
                  <ul className="divide-y divide-line-soft rounded-card border border-line">
                    {rows.slice(0, 8).map((s) => (
                      <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                        <span className="min-w-0 flex-1 truncate">
                          {locale === "en" && s.nameEn ? s.nameEn : s.nameAr}
                        </span>
                        <span className="num text-[14px] text-muted">
                          {formatNumber(s.durationMin, locale)} · {formatMoney(s.priceFils, locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap items-center gap-4">
                  <ServiceFormDialog triggerClassName="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover" />
                  <Link href="/settings/services" className="text-[14px] font-medium text-brand">
                    {t("allServices")}
                  </Link>
                </div>
              </div>
            );
          } else if (key === "bundles") {
            const data = await withTenant(ctx.clinic.id, async (tx) => ({
              services: await listServices(tx, actor),
              bundles: await listBundles(tx),
            }));
            const options = data.services
              .filter((s) => s.active)
              .map((s) => ({ id: s.id, name: locale === "en" && s.nameEn ? s.nameEn : s.nameAr }));
            body = (
              <div className="flex flex-col gap-4">
                {data.bundles.length > 0 && (
                  <ul className="divide-y divide-line-soft rounded-card border border-line">
                    {data.bundles.map((b) => (
                      <li key={b.id} className="flex items-center gap-3 px-4 py-2.5">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">
                            {locale === "en" && b.nameEn ? b.nameEn : b.nameAr}
                          </span>
                          <span className="block text-[13px] text-muted">
                            {b.lines
                              .map(
                                (l) =>
                                  `${locale === "en" && l.nameEn ? l.nameEn : l.nameAr} × ${formatNumber(l.sessions, locale)}`,
                              )
                              .join(" · ")}
                          </span>
                        </span>
                        <span className="num text-[14px] text-muted">{formatMoney(b.priceFils, locale)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {options.length > 0 ? (
                  <div>
                    <BundleFormDialog
                      services={options}
                      triggerClassName="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover"
                    />
                  </div>
                ) : (
                  <p className="text-muted">{t("bundlesNeedService")}</p>
                )}
              </div>
            );
          } else if (key === "team") {
            const { seats } = await withTenant(ctx.clinic.id, (tx) => listTeam(tx, actor));
            body = (
              <AddMemberForm
                seatsFull={seats.limit !== null && seats.used >= seats.limit}
                emailInvites={emailAvailable()}
              />
            );
          } else {
            const data = await withTenant(ctx.clinic.id, (tx) => getBookingAdmin(tx, actor));
            body = (
              <BookingSettingsForm
                initial={data.settings}
                services={data.services}
                practitioners={data.practitioners}
                link={`${clinicOrigin(data.slug, getEnv().APP_BASE_DOMAIN)}/book`}
              />
            );
          }

          return (
            <Page narrow="lg">
              <PageHeader
                back={{ href: "/", label: t("back") }}
                title={t("title")}
                meta={
                  <span className="num">
                    {t("step", {
                      n: formatNumber(index + 1, locale),
                      total: formatNumber(STEP_KEYS.length, locale),
                    })}
                  </span>
                }
              />
              <ol className="mb-5 flex flex-wrap gap-2" aria-label={t("title")}>
                {STEP_KEYS.map((k, i) => (
                  <li key={k}>
                    <Link
                      href={step(i + 1)}
                      aria-current={i === index ? "step" : undefined}
                      className={`inline-flex min-h-11 items-center sm:min-h-9 gap-2 rounded-button border px-3 text-[14px] ${
                        i === index
                          ? "border-brand bg-brand-tint font-medium"
                          : "border-line-strong hover:bg-surface-2"
                      }`}
                    >
                      {steps[i]?.done && <span aria-hidden>✓</span>}
                      {ts(k)}
                      {steps[i]?.done && <span className="sr-only">{t("done")}</span>}
                    </Link>
                  </li>
                ))}
              </ol>
              <p className="mb-3 font-medium">{t("core", { n: formatNumber(coreDone, locale) })}</p>
              {!hasPractitioner && (
                <Link href="/settings/team" className="mb-4 block text-amber-text underline">
                  {t("noPractitioner")}
                </Link>
              )}
              <Card title={ts(key)} bodyClassName="p-5 sm:p-6">
                <p className="mb-4 text-muted">{t(`desc.${key}`)}</p>
                {body}
              </Card>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                {index > 0 && (
                  <Link
                    href={step(index)}
                    className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
                  >
                    {t("previous")}
                  </Link>
                )}
                {last ? (
                  <Link
                    href="/"
                    className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover"
                  >
                    {!steps[index].done ? t("phoneOnly") : t("finish")}
                  </Link>
                ) : (
                  <>
                    <Link
                      href={step(index + 2)}
                      className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover"
                    >
                      {t("next")}
                    </Link>
                    <Link href={step(index + 2)} className="text-[14px] text-muted hover:underline">
                      {key === "team" && !steps[index].done && hasPractitioner ? t("solo") : t("skip")}
                    </Link>
                  </>
                )}
              </div>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
