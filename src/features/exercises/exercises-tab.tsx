import { getTranslations } from "next-intl/server";
import { PrintButton } from "@/features/billing/print-button";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber } from "@/lib/format";
import { AssignExercise, ShareButton, StopButton } from "./exercise-controls";
import type { AssignmentView } from "./service";
import { doseLine } from "./text";
import { RemoveEntryButton } from "@/features/records/remove-controls";

/** The record's Exercises tab (physio): the current home programme, stopped ones, assigning, printing and sharing. */
export async function ExercisesTab({
  patientId,
  patientName,
  clinicName,
  assignments,
  library,
  canWrite,
  removable = [],
  locale,
}: {
  patientId: string;
  patientName: string;
  clinicName: string;
  assignments: AssignmentView[];
  library: { id: string; name: string }[];
  canWrite: boolean;
  /** Assignments this person may remove (a wrong entry; stopping is for a finished one). */
  removable?: string[];
  locale: Locale;
}) {
  const t = await getTranslations("Exercises");
  const active = assignments.filter((a) => !a.stoppedOn);
  const stopped = assignments.filter((a) => a.stoppedOn);
  return (
    <section className="mt-5 flex flex-col gap-5">
      <header className="hidden print:block">
        <h2 className="text-[20px] font-semibold">{t("sheetTitle")}</h2>
        <p>
          {clinicName} · {patientName} · <span className="num">{formatDate(new Date(), locale)}</span>
        </p>
      </header>
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        {canWrite && <AssignExercise patientId={patientId} library={library} />}
        {active.length > 0 && (
          <>
            <PrintButton
              label={t("print")}
              className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
            />
            <ShareButton patientId={patientId} />
          </>
        )}
      </div>
      {active.length === 0 && <p className="text-muted print:hidden">{t("none")}</p>}
      <ol className="flex flex-col gap-3">
        {active.map((x, i) => (
          <li key={x.id} className="rounded-card border border-line bg-surface p-4 print:break-inside-avoid">
            <p className="flex flex-wrap items-baseline gap-x-3">
              <span className="num text-muted">{formatNumber(i + 1, locale)}.</span>
              <span className="text-[16px] font-semibold">{x.name}</span>
              {canWrite && <StopButton id={x.id} />}
            </p>
            {doseLine(x) && <p className="mt-1 text-[15px]">{doseLine(x)}</p>}
            <p className="mt-1 whitespace-pre-wrap text-[15px] text-ink-2">{x.instructions}</p>
            {x.note && <p className="mt-1 text-[14px] text-muted">{x.note}</p>}
            {removable.includes(x.id) && (
              <div className="mt-2 print:hidden">
                <RemoveEntryButton kind="exercise" id={x.id} />
              </div>
            )}
          </li>
        ))}
      </ol>
      {stopped.length > 0 && (
        <details className="print:hidden">
          <summary className="cursor-pointer py-2">
            {t("stopped")} ({formatNumber(stopped.length, locale)})
          </summary>
          <ul className="mt-1 text-[14px] text-muted">
            {stopped.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-x-2">
                <span>
                  {x.name} ·{" "}
                  <span className="num">
                    {formatDate(new Date(`${x.startedOn}T12:00:00Z`), locale)} →{" "}
                    {formatDate(new Date(`${x.stoppedOn}T12:00:00Z`), locale)}
                  </span>
                </span>
                {removable.includes(x.id) && <RemoveEntryButton kind="exercise" id={x.id} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
