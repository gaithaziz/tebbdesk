import { SettingsMenu } from "@/features/settings/settings-menu";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { BundleFormDialog } from "@/features/bundles/bundle-form";
import { listBundles } from "@/features/bundles/service";
import { ActiveToggle } from "@/features/settings/active-toggle";
import { listServices } from "@/features/settings/service";
import { ServiceFormDialog } from "@/features/settings/service-form";
import { StaffGate } from "@/features/staff/staff-gate";
import { formatMoney, formatNumber } from "@/lib/format";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";

export async function generateMetadata() {
  const t = await getTranslations("Settings.services");
  return { title: t("title") };
}

export default function ServicesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx, locale) => {
          const t = await getTranslations("Settings.services");
          const actor = {
            clinicId: ctx.clinic.id,
            userId: ctx.user.id,
            memberId: ctx.member.id,
            role: ctx.member.role,
          };
          const { rows, bundles } = await withTenant(ctx.clinic.id, async (tx) => ({
            rows: await listServices(tx, actor),
            bundles: await listBundles(tx),
          }));
          const tb = await getTranslations("Settings.bundles");
          const options = rows
            .filter((r) => r.active)
            .map((r) => ({ id: r.id, name: locale === "en" && r.nameEn ? r.nameEn : r.nameAr }));
          type Rows = typeof rows;
          const renderServices = (rows: Rows) => (
            <>
              {" "}
              {/* Phones: one card per service (a table would scroll sideways). */}
              <ul className="flex flex-col gap-3 sm:hidden">
                {rows.map((s) => (
                  <li
                    key={s.id}
                    className={`rounded-card border border-line bg-surface p-4 ${s.active ? "" : "text-muted"}`}
                  >
                    <p className="text-[16px] font-medium">
                      {locale === "en" && s.nameEn ? s.nameEn : s.nameAr}
                      {!s.active && (
                        <span className="ms-2 text-[13px] font-normal text-muted">{t("inactive")}</span>
                      )}
                    </p>
                    <p className="num mt-1 text-[14px] text-muted">
                      {t("minutes", { n: formatNumber(s.durationMin, locale) })} ·{" "}
                      {formatMoney(s.priceFils, locale)}
                      {s.isBookableOnline ? ` · ${t("bookableOnline")}` : ""}
                    </p>
                    <div className="mt-3 flex items-center gap-2">
                      <ServiceFormDialog
                        active={s.active}
                        triggerClassName="rounded-button border border-line-strong px-3 py-1.5 text-[14px] font-medium hover:bg-surface-2"
                        service={{
                          id: s.id,
                          nameAr: s.nameAr,
                          nameEn: s.nameEn,
                          durationMin: s.durationMin,
                          price: formatMoney(s.priceFils, "en", { unit: false }).replace(/,/g, ""),
                          isBookableOnline: s.isBookableOnline,
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto rounded-card border border-line bg-surface sm:block">
                <table className="w-full text-[15px]">
                  <thead className="border-b border-line text-[13px] text-muted">
                    <tr className="text-start">
                      <th className="px-4 py-2.5 text-start font-medium">{t("nameAr")}</th>
                      <th className="px-4 py-2.5 text-start font-medium">{t("duration")}</th>
                      <th className="px-4 py-2.5 text-start font-medium">{t("price")}</th>
                      <th className="px-4 py-2.5 text-start font-medium">{t("bookableOnline")}</th>
                      <th className="px-4 py-2.5">
                        <span className="sr-only">{t("edit")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft">
                    {rows.map((s) => (
                      <tr key={s.id} className={s.active ? "" : "text-muted"}>
                        <td className="px-4 py-3 text-[16px] font-medium">
                          {locale === "en" && s.nameEn ? s.nameEn : s.nameAr}
                          {!s.active && (
                            <span className="ms-2 text-[13px] font-normal text-muted">{t("inactive")}</span>
                          )}
                        </td>
                        <td className="num px-4">
                          {t("minutes", { n: formatNumber(s.durationMin, locale) })}
                        </td>
                        <td className="num whitespace-nowrap px-4">{formatMoney(s.priceFils, locale)}</td>
                        <td className="px-4">{s.isBookableOnline ? t("yes") : t("no")}</td>
                        <td className="px-4 text-end">
                          <span className="inline-flex items-center gap-1">
                            <ServiceFormDialog
                              triggerClassName="rounded-control px-2.5 py-1 text-[14px] hover:bg-surface-2"
                              service={{
                                id: s.id,
                                nameAr: s.nameAr,
                                nameEn: s.nameEn,
                                durationMin: s.durationMin,
                                price: formatMoney(s.priceFils, "en", { unit: false }).replace(/,/g, ""),
                                isBookableOnline: s.isBookableOnline,
                              }}
                            />
                            <ActiveToggle id={s.id} active={s.active} />
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          );
          return (
            <Page narrow="xl">
              <PageHeader
                nav={<SettingsMenu ctx={ctx} current="services" />}
                back={{ href: "/settings", label: t("back") }}
                title={t("title")}
                actions={
                  <ServiceFormDialog triggerClassName="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover" />
                }
              />
              {rows.length === 0 ? (
                <div className="mt-16 text-center">
                  <h2 className="text-[18px] font-semibold">{t("empty.title")}</h2>
                  <p className="mt-1 text-muted">{t("empty.body")}</p>
                </div>
              ) : (
                <>
                  {renderServices(rows.filter((r) => r.active))}
                  {rows.some((r) => !r.active) && (
                    <details className="mt-4">
                      <summary className="cursor-pointer py-2">
                        {t("inactive")} ({formatNumber(rows.filter((r) => !r.active).length, locale)})
                      </summary>
                      {renderServices(rows.filter((r) => !r.active))}
                    </details>
                  )}{" "}
                </>
              )}
              {options.length > 0 && (
                <section className="mt-8" aria-label={tb("title")}>
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h2 className="text-[18px] font-semibold">{tb("title")}</h2>
                    <BundleFormDialog
                      services={options}
                      triggerClassName="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
                    />
                  </div>
                  {bundles.length === 0 ? (
                    <p className="rounded-card border border-line bg-surface px-4 py-4 text-muted">
                      {tb("empty")}
                    </p>
                  ) : (
                    <ul className="divide-y divide-line-soft rounded-card border border-line bg-surface">
                      {bundles.map((b) => (
                        <li
                          key={b.id}
                          className={`flex items-center gap-3 px-4 py-3 ${b.active ? "" : "text-muted"}`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">
                              {locale === "en" && b.nameEn ? b.nameEn : b.nameAr}
                              {!b.active && (
                                <span className="ms-2 text-[13px] text-muted">{t("inactive")}</span>
                              )}
                            </p>
                            <p className="num text-[14px] text-muted">
                              {b.lines
                                .map(
                                  (l) =>
                                    `${locale === "en" && l.nameEn ? l.nameEn : l.nameAr} × ${formatNumber(l.sessions, locale)}`,
                                )
                                .join(" + ")}
                              {b.lines.some((l) => !l.active) && (
                                <span className="ms-2 text-red-text-2">{tb("lineStopped")}</span>
                              )}
                            </p>
                          </div>
                          <span className="num whitespace-nowrap">{formatMoney(b.priceFils, locale)}</span>
                          <BundleFormDialog
                            services={options}
                            triggerClassName="rounded-control px-2.5 py-1 text-[14px] hover:bg-surface-2"
                            bundle={{
                              id: b.id,
                              nameAr: b.nameAr,
                              nameEn: b.nameEn,
                              price: formatMoney(b.priceFils, "en", { unit: false }).replace(/,/g, ""),
                              lines: b.lines.map((l) => ({ serviceId: l.serviceId, sessions: l.sessions })),
                              validDays: b.validDays,
                              isBookableOnline: b.isBookableOnline,
                              active: b.active,
                            }}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
