import { getTranslations } from "next-intl/server";
import { PrintButton } from "@/features/billing/print-button";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber } from "@/lib/format";
import { NewPrescription, VoidButton } from "./rx-controls";
import type { PrescriptionView } from "./service";

/** The record's Prescriptions tab: write one, print it (shell hidden in print), void a mistaken one. */
export async function PrescriptionsTab({
  patientId,
  patientName,
  clinicName,
  items,
  canWrite,
  startNew = false,
  locale,
}: {
  patientId: string;
  patientName: string;
  clinicName: string;
  items: PrescriptionView[];
  canWrite: boolean;
  startNew?: boolean;
  locale: Locale;
}) {
  const t = await getTranslations("Prescriptions");
  const renderItems = (items: PrescriptionView[]) =>
    items.map((rx) => (
      <article
        key={rx.id}
        className={`rounded-card border border-line bg-surface p-5 print:border-0 print:p-0 ${rx.voidedAt ? "opacity-70 print:hidden" : ""}`}
      >
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line-soft pb-3">
          <h3 className="text-[16px] font-semibold">{t("title")}</h3>
          <span className="num text-[14px] text-muted">
            {formatDate(new Date(`${rx.date}T12:00:00Z`), locale)}
          </span>
          <span className="text-[14px] text-muted">{rx.authorName}</span>
          {rx.voidedAt && (
            <span className="rounded-chip bg-red-bg px-2 text-[13px] text-red-text">{t("voided")}</span>
          )}
          {!rx.voidedAt && (
            <PrintButton
              label={t("print")}
              className="ms-auto text-[14px] text-brand hover:underline print:hidden"
            />
          )}
        </header>
        <p className="mt-2 hidden text-[15px] print:block">
          {clinicName} · {patientName}
        </p>
        <ol className="mt-3 flex flex-col gap-3">
          {rx.items.map((i, n) => (
            <li key={n} className="print:break-inside-avoid">
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="num text-muted">{formatNumber(n + 1, locale)}.</span>
                <span className="text-[16px] font-semibold" dir="auto">
                  {i.drug}
                </span>
                {i.dose && <span className="text-[15px]">{i.dose}</span>}
              </p>
              <p className="text-[14px] text-ink-2">
                {[i.frequency, i.duration].filter(Boolean).join(" · ")}
              </p>
              {i.instructions && <p className="text-[14px] text-muted">{i.instructions}</p>}
            </li>
          ))}
        </ol>
        {rx.note && <p className="mt-3 text-[14px] text-muted">{rx.note}</p>}
        {rx.voidedAt && rx.voidReason && (
          <p className="mt-2 text-[14px] text-red-text-2">{t("voidedBecause", { reason: rx.voidReason })}</p>
        )}
        {canWrite && !rx.voidedAt && (
          <div className="mt-3">
            <VoidButton id={rx.id} />
          </div>
        )}
      </article>
    ));
  return (
    <section className="mt-5 flex flex-col gap-5">
      {canWrite && (
        <div className="print:hidden">
          <NewPrescription patientId={patientId} startOpen={startNew} />
        </div>
      )}
      {items.length === 0 && <p className="text-muted print:hidden">{t("none")}</p>}
      {renderItems(items.slice(0, 1))}
      {items.length > 1 && (
        <details>
          <summary className="cursor-pointer py-3">{t("history")}</summary>
          {renderItems(items.slice(1))}
        </details>
      )}
    </section>
  );
}
