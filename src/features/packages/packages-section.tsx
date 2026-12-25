import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { BillBundle, EndPlan } from "@/features/bundles/plan-controls";
import type { PendingBundle } from "@/features/bundles/service";
import { SellPackage } from "./sell-package";
import type { PackageView } from "./service";

/** The patient panel's packages block: progress per package, and (for those who collect payments) selling a new one. */
export async function PackagesSection({
  patientId,
  packages,
  services,
  canSell,
  canEnd,
  pending,
  locale,
}: {
  patientId: string;
  packages: PackageView[];
  services: { id: string; name: string; priceFils: number }[];
  canSell: boolean;
  /** May end a plan early and hand money back. */
  canEnd: boolean;
  /** Bundles booked but not started yet. */
  pending: PendingBundle[];
  locale: Locale;
}) {
  const t = await getTranslations("Packages");
  // Lines of one plan sit together (the list is newest first, so a plan stays at its newest line's place).
  const groups: PackageView[][] = [];
  for (const p of packages) {
    const g = p.planId ? groups.find((x) => x[0].planId === p.planId) : undefined;
    if (g) g.push(p);
    else groups.push([p]);
  }
  const active = (group: PackageView[]) =>
    group.some((p) => !p.cancelled && !p.expired && p.sessionsUsed < p.sessionsTotal);
  const renderPackages = (groups: PackageView[][]) => (
    <ul className="mt-2 flex flex-col gap-4">
      {groups.map((g) => (
        <li key={g[0].planId ?? g[0].id}>
          {(g.length > 1 || g[0].planTitle) && (
            <p className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold">
                {g[0].planTitle ?? t("planLines", { n: formatNumber(g.length, locale) })}
              </span>
              <span className="num text-[14px] text-muted">
                {formatMoney(
                  g.reduce((s, p) => s + p.priceFils, 0),
                  locale,
                )}
              </span>
            </p>
          )}
          <ul className={`flex flex-col gap-3 ${g.length > 1 ? "border-s-2 border-line ps-3" : ""}`}>
            {g.map((p) => {
              const left = p.sessionsTotal - p.sessionsUsed;
              const inactive = p.cancelled || p.expired || left === 0;
              return (
                <li key={p.id} className={inactive ? "text-muted" : ""}>
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium">{p.serviceName}</span>
                    <span className="num text-[14px]">
                      {t("progress", {
                        used: formatNumber(p.sessionsUsed, locale),
                        total: formatNumber(p.sessionsTotal, locale),
                      })}
                    </span>
                    {p.billMode === "per_visit" && (
                      <span className="text-[13px] text-muted">{t("perVisitBadge")}</span>
                    )}
                    {p.expired && <span className="text-[13px] text-red-text-2">{t("expired")}</span>}
                    {p.cancelled && <span className="text-[13px] text-muted">{t("ended")}</span>}
                    {!p.expired && !p.cancelled && left === 0 && (
                      <span className="text-[13px] text-muted">{t("finished")}</span>
                    )}
                  </p>
                  <div
                    role="progressbar"
                    aria-label={p.serviceName}
                    aria-valuetext={t("progress", {
                      used: formatNumber(p.sessionsUsed, locale),
                      total: formatNumber(p.sessionsTotal, locale),
                    })}
                    aria-valuemin={0}
                    aria-valuemax={p.sessionsTotal}
                    aria-valuenow={p.sessionsUsed}
                    className="mt-1 flex h-2 gap-0.5"
                  >
                    {Array.from({ length: Math.min(p.sessionsTotal, 24) }, (_, i) => (
                      <span
                        key={i}
                        className={`flex-1 rounded-chip ${i < p.sessionsUsed ? "bg-brand" : "bg-surface-2"}`}
                      />
                    ))}
                  </div>
                  {p.expiresOn && !p.expired && (
                    <p className="num mt-1 text-[13px] text-muted">
                      {t("validUntil", {
                        date: formatDate(new Date(`${p.expiresOn}T12:00:00Z`), locale),
                      })}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {canEnd && active(g) && <EndPlan packageId={g[0].id} />}
        </li>
      ))}
    </ul>
  );
  // Nothing sold yet: only the way to sell, or nothing at all.
  if (packages.length === 0 && pending.length === 0)
    return canSell && services.length > 0 ? (
      <div className="border-b border-line px-6 py-3">
        <SellPackage patientId={patientId} services={services} />
      </div>
    ) : null;
  return (
    <section aria-label={t("title")} className="border-b border-line px-6 py-4">
      <h3 className="text-[14px] font-semibold text-muted">{t("title")}</h3>
      {pending.length > 0 && (
        <ul className="mt-2 flex flex-col gap-2">
          {pending.map((b) => (
            <li key={b.bundleId} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium">{b.name}</span>
              <span className="num text-[14px] text-muted">
                {t("notStarted", { amount: formatMoney(b.priceFils, locale) })}
              </span>
              {canSell && <BillBundle patientId={patientId} bundleId={b.bundleId} />}
            </li>
          ))}
        </ul>
      )}
      <>
        {renderPackages(groups.filter(active))}
        {groups.some((g) => !active(g)) && (
          <details>
            <summary className="cursor-pointer py-2">{t("past")}</summary>
            {renderPackages(groups.filter((g) => !active(g)))}
          </details>
        )}
      </>
      {canSell && services.length > 0 && <SellPackage patientId={patientId} services={services} />}
    </section>
  );
}
