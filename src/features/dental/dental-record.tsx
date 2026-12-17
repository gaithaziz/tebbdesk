"use client";

import { useLocale, useTranslations } from "next-intl";
import { RemoveEntryButton } from "@/features/records/remove-controls";
import { useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { AddFold } from "@/components/ui/add-fold";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatNumber, formatDate } from "@/lib/format";
import { OpenFileButton } from "@/features/clinical/open-file-button";
import { UploadButton } from "@/features/clinical/upload-button";
import { addToPlanAction } from "@/features/plans/actions";
import type { ToothCondition, ToothStatus } from "@/server/db/schema";
import { addChartEntryAction } from "./actions";
import { ConditionList, type ConditionDto } from "./condition-list";
import { conditionName, entryColour, groupByTooth, toothKey, type ChartEntry } from "./state";

const STATUSES: ToothStatus[] = ["existing", "planned", "done"];
const field = "rounded-button border border-line-strong bg-surface px-3 py-2 text-start focus:border-brand";

/** A condition's colour and name, side by side. Colour carries the meaning the clinic gave it. */
export function ConditionTag({ colour, name }: { colour: string; name: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: colour }} />
      {name}
    </span>
  );
}

/**
 * The Teeth tab: findings written as text («16», «upper right 6», «bridge 14–16») with a condition from the clinic's
 * own list and a status, grouped by tooth, newest first. Each tooth has its X-rays and «add to plan». No chart: the
 * doctor writes the tooth the way they name it.
 */
export function DentalRecord({
  patientId,
  entries,
  conditions,
  canWrite,
  removable = [],
  files = [],
}: {
  patientId: string;
  entries: (Omit<ChartEntry, "createdAt"> & { createdAt: string })[];
  conditions: ConditionDto[];
  canWrite: boolean;
  /** Findings this person may remove. */
  removable?: string[];
  /** X-rays and photos attached to a tooth. */
  files?: { id: string; tooth: string; name: string | null; createdAt: string }[];
}) {
  const tp = useTranslations("Patients");
  const t = useTranslations("Dental");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const toothInput = useRef<HTMLInputElement>(null);
  const tc = (k: ToothCondition) => t(`conditions.${k}`);
  const log: ChartEntry[] = entries.map((e) => ({ ...e, createdAt: new Date(e.createdAt) }));
  const groups = groupByTooth(log);
  const [f, setF] = useState({
    tooth: "",
    conditionId: conditions[0]?.id ?? "",
    status: "existing",
    note: "",
  });
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [plan, setPlan] = useState<{ key: string; tooth: string; description: string; price: string } | null>(
    null,
  );
  const [planMsg, setPlanMsg] = useState<{ key: string; text: string } | null>(null);
  const conditionId = conditions.some((c) => c.id === f.conditionId)
    ? f.conditionId
    : (conditions[0]?.id ?? "");

  function writeFor(tooth: string) {
    // The form has to be on screen before it can take focus.
    flushSync(() => {
      setAdding(true);
      setF((v) => ({ ...v, tooth }));
    });
    toothInput.current?.focus();
    toothInput.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  return (
    <div className="flex flex-col gap-5">
      {canWrite && (
        <AddFold label={t("addFinding")} open={adding} onOpenChange={setAdding}>
          <form
            aria-label={t("addFinding")}
            className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              start(async () => {
                const res = await addChartEntryAction({
                  patientId,
                  tooth: f.tooth,
                  conditionId,
                  status: f.status,
                  note: f.note || null,
                });
                if (res.ok) {
                  setF((v) => ({ ...v, tooth: "", note: "" }));
                  router.refresh();
                } else setError(t("errors.invalid"));
              });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-[14px] font-medium">{t("toothOrArea")}</span>
                <input
                  ref={toothInput}
                  required
                  maxLength={40}
                  list="dental-teeth"
                  value={f.tooth}
                  placeholder={t("toothPlaceholder")}
                  onChange={(e) => setF({ ...f, tooth: e.target.value })}
                  className={field}
                />
                <datalist id="dental-teeth">
                  {groups.map((g) => (
                    <option key={g.key} value={g.tooth} />
                  ))}
                </datalist>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[14px] font-medium">{t("status")}</span>
                <select
                  value={f.status}
                  onChange={(e) => setF({ ...f, status: e.target.value })}
                  className={field}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(`statuses.${s}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 flex w-full items-center justify-between gap-3 text-[14px] font-medium">
                {t("condition")}
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="text-[14px] font-normal text-brand hover:underline"
                >
                  {t("editList")}
                </button>
              </legend>
              <div className="flex flex-wrap gap-2">
                {conditions.map((c) => (
                  <label
                    key={c.id}
                    className="flex min-h-10 cursor-pointer items-center rounded-button border border-line-strong px-3 has-checked:border-ink has-checked:bg-surface-2 has-checked:font-medium has-focus-visible:outline-2 has-focus-visible:outline-brand"
                  >
                    <input
                      type="radio"
                      name="dental-condition"
                      value={c.id}
                      checked={conditionId === c.id}
                      onChange={() => setF({ ...f, conditionId: c.id })}
                      className="sr-only"
                    />
                    <ConditionTag colour={c.colour} name={conditionName(c, tc)} />
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1">
              <span className="text-[14px] font-medium">
                {t("note")} <span className="font-normal text-muted">{t("optional")}</span>
              </span>
              <input
                maxLength={300}
                value={f.note}
                placeholder={t("notePlaceholder")}
                onChange={(e) => setF({ ...f, note: e.target.value })}
                className={field}
              />
            </label>
            {error && (
              <p role="alert" className="text-[14px] text-red-text-2">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={pending || !conditionId}
              className="self-start rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {t("add")}
            </button>
          </form>
        </AddFold>
      )}

      {editing && (
        <ConditionList
          conditions={conditions}
          onClose={() => setEditing(false)}
          onAdded={(id) => setF((v) => ({ ...v, conditionId: id }))}
        />
      )}

      {groups.length === 0 ? (
        <p className="rounded-card border border-dashed border-line-strong px-4 py-6 text-center text-muted">
          {canWrite ? t("emptyWrite") : t("empty")}
        </p>
      ) : (
        <ul aria-label={t("recordLabel")} className="flex flex-col gap-3">
          {groups.map((g) => {
            const xrays = files.filter((x) => toothKey(x.tooth) === g.key);
            const latest = g.entries[0];
            const renderEntries = (entries: typeof g.entries) => (
              <ul className="flex flex-col px-4 py-2 text-[15px]">
                {entries.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1">
                    <ConditionTag colour={entryColour(e)} name={conditionName(e, tc)} />
                    {e.surface && <span className="text-muted">({t(`surfaces.${e.surface}`)})</span>}
                    <span className={e.status === "planned" ? "text-amber-text" : "text-muted"}>
                      {t(`statuses.${e.status}`)}
                    </span>
                    {e.note && <span className="text-ink-2">{e.note}</span>}
                    <span className="num ms-auto text-[13px] text-muted">
                      {formatDate(e.createdAt, locale)}
                    </span>
                    {removable.includes(e.id) && <RemoveEntryButton kind="dental_finding" id={e.id} />}
                  </li>
                ))}
              </ul>
            );
            return (
              <li key={g.key} className="rounded-card border border-line bg-surface">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line-soft px-4 py-3">
                  <h3 className="num text-[16px] font-semibold">{g.tooth}</h3>
                  <span className="text-[14px] text-muted">
                    <ConditionTag colour={entryColour(latest)} name={conditionName(latest, tc)} />
                  </span>
                  {canWrite && (
                    <span className="ms-auto flex gap-4 text-[14px]">
                      <button
                        type="button"
                        onClick={() => writeFor(g.tooth)}
                        className="font-medium text-brand hover:underline"
                      >
                        {t("addHere")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPlanMsg(null);
                          setPlan({
                            key: g.key,
                            tooth: g.tooth,
                            description: conditionName(latest, tc),
                            price: "",
                          });
                        }}
                        className="font-medium text-brand hover:underline"
                      >
                        {t("addToPlan")}
                      </button>
                    </span>
                  )}
                </div>
                {renderEntries(g.entries.slice(0, 1))}
                {g.entries.length > 1 && (
                  <details>
                    <summary className="cursor-pointer px-4 py-2 text-sm">
                      {tp("history")} ({formatNumber(g.entries.length - 1, locale)})
                    </summary>
                    {renderEntries(g.entries.slice(1))}
                  </details>
                )}
                {plan?.key === g.key && (
                  <form
                    className="flex flex-wrap items-end gap-2 border-t border-line-soft px-4 py-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      start(async () => {
                        const res = await addToPlanAction({
                          patientId,
                          description: plan.description,
                          tooth: plan.tooth,
                          price: plan.price,
                        });
                        if (res.ok) {
                          setPlan(null);
                          setPlanMsg({ key: g.key, text: t("addedToPlan") });
                          router.refresh();
                        } else setPlanMsg({ key: g.key, text: t("errors.invalid") });
                      });
                    }}
                  >
                    <input
                      required
                      maxLength={200}
                      aria-label={t("planDescription")}
                      placeholder={t("planDescription")}
                      value={plan.description}
                      onChange={(e) => setPlan({ ...plan, description: e.target.value })}
                      className={`${field} min-w-0 flex-1`}
                    />
                    <input
                      required
                      inputMode="decimal"
                      dir="ltr"
                      aria-label={t("planPrice")}
                      placeholder={t("planPrice")}
                      value={plan.price}
                      onChange={(e) => setPlan({ ...plan, price: e.target.value })}
                      className={`${field} w-32`}
                    />
                    <button
                      type="submit"
                      disabled={pending}
                      className="rounded-button bg-brand px-4 py-2 font-medium text-white disabled:opacity-50"
                    >
                      {t("addToPlanConfirm")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlan(null)}
                      className="px-3 py-2 text-muted hover:underline"
                    >
                      {t("cancel")}
                    </button>
                  </form>
                )}
                {planMsg?.key === g.key && (
                  <p role="status" className="px-4 pb-2 text-[14px] text-good-text">
                    {planMsg.text}
                  </p>
                )}
                {(xrays.length > 0 || canWrite) && (
                  <details className="border-t border-line-soft px-4 py-2.5 text-sm">
                    <summary className="cursor-pointer">
                      {t("xrays")} ({formatNumber(xrays.length, locale)})
                    </summary>
                    <div className="flex flex-wrap gap-3 py-2">
                      {xrays.map((x) => (
                        <OpenFileButton
                          key={x.id}
                          fileId={x.id}
                          label={formatDate(new Date(x.createdAt), locale)}
                          className="num text-brand hover:underline"
                        />
                      ))}
                      {canWrite && (
                        <UploadButton
                          patientId={patientId}
                          kind="xray"
                          tooth={g.tooth}
                          label={t("uploadXray")}
                          className="font-medium text-brand hover:underline"
                        />
                      )}
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
