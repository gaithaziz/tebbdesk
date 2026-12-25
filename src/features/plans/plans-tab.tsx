import { AddFold } from "@/components/ui/add-fold";
import { getTranslations } from "next-intl/server";
import { PrintButton } from "@/features/billing/print-button";
import type { Locale } from "@/i18n/routing";
import type { PatientHit } from "@/features/appointments/service";
import { formatDate, formatMoney, formatNumber, formatTime } from "@/lib/format";
import { AddItem, ItemActions, NewPlan } from "./plan-controls";
import type { PlanView } from "./service";
import { RemoveEntryButton } from "@/features/records/remove-controls";

const TONE: Record<string, string> = {
  planned: "bg-surface-2 text-muted",
  booked: "bg-amber-bg text-amber-text",
  done: "bg-surface-2 text-good-text",
  cancelled: "bg-surface-2 text-muted line-through",
};

/** The record's Plan tab: plans by phase with prices, per-tooth items for dental clinics, totals, and a printable view. */
export async function PlansTab({
  patientId,
  plans,
  canWrite,
  removable = [],
  dental,
  patient,
  locale,
}: {
  patientId: string;
  plans: PlanView[];
  canWrite: boolean;
  /** Plans and items this person may remove. */
  removable?: string[];
  dental: boolean;
  patient?: PatientHit;
  locale: Locale;
}) {
  const t = await getTranslations("TreatmentPlans");
  return (
    <section className="mt-5 flex flex-col gap-6">
      {canWrite && (
        <div className="print:hidden">
          <AddFold label={t("newPlan")}>
            <NewPlan patientId={patientId} />
          </AddFold>
        </div>
      )}
      {plans.length === 0 && <p className="text-muted">{t("none")}</p>}
      {plans.map((p) => {
        const phases = [...new Set(p.items.map((i) => i.phase))];
        return (
          <article key={p.id} className="rounded-card border border-line bg-surface">
            <header className="flex flex-wrap items-center gap-3 border-b border-line-soft px-5 py-3">
              <h3 className="text-[16px] font-semibold">{p.title}</h3>
              <span className="num text-[13px] text-muted">{formatDate(p.createdAt, locale)}</span>
              <PrintButton
                label={t("print")}
                className="ms-auto text-[14px] text-brand hover:underline print:hidden"
              />
              {removable.includes(p.id) && (
                <span className="print:hidden">
                  <RemoveEntryButton kind="plan" id={p.id} />
                </span>
              )}
            </header>
            {phases.map((phase) => (
              <div key={phase} className="border-b border-line-soft px-5 py-3 last:border-0">
                {phases.length > 1 && (
                  <h4 className="text-[13px] font-semibold text-muted">
                    {t("phaseN", { n: formatNumber(phase, locale) })}
                  </h4>
                )}
                <ul className="mt-1">
                  {p.items
                    .filter((i) => i.phase === phase)
                    .map((i) => (
                      <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                        {i.tooth !== null && (
                          <span className="num rounded-chip border border-line px-1.5 text-[13px]">
                            {i.tooth}
                          </span>
                        )}
                        <span className={i.status === "cancelled" ? "text-muted line-through" : ""}>
                          {i.description}
                        </span>
                        <span className="num text-[14px] text-muted">{formatMoney(i.priceFils, locale)}</span>
                        <span className={`rounded-chip px-2 text-[13px] ${TONE[i.status]}`}>
                          {t(`status.${i.status}`)}
                        </span>
                        {i.appointmentStartsAt && (
                          <span className="num text-[13px] text-amber-text">
                            {formatDate(i.appointmentStartsAt, locale)} ·{" "}
                            {formatTime(i.appointmentStartsAt, locale)}
                          </span>
                        )}
                        {canWrite && (
                          <ItemActions
                            itemId={i.id}
                            status={i.status}
                            patient={patient}
                            remove={
                              removable.includes(i.id) ? (
                                <RemoveEntryButton kind="plan_item" id={i.id} />
                              ) : null
                            }
                          />
                        )}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
            {canWrite && (
              <div className="border-t border-line-soft px-5 py-3 print:hidden">
                <AddItem planId={p.id} dental={dental} />
              </div>
            )}
            <footer className="grid grid-cols-3 gap-3 border-t border-line px-5 py-3 text-[14px]">
              <div>
                <p className="text-muted">{t("total")}</p>
                <p className="num font-semibold">{formatMoney(p.totalFils, locale)}</p>
              </div>
              <div>
                <p className="text-muted">{t("doneTotal")}</p>
                <p className="num font-semibold">{formatMoney(p.doneFils, locale)}</p>
              </div>
              <div>
                <p className="text-muted">{t("remaining")}</p>
                <p className="num font-semibold">{formatMoney(p.remainingFils, locale)}</p>
              </div>
            </footer>
          </article>
        );
      })}
    </section>
  );
}
