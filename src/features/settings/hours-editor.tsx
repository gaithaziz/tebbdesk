"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { saveHoursAction, type SettingsResult } from "./actions";
import { WEEKDAYS, type WorkingHours } from "./hours";

const time = "w-32 rounded-control border border-line-strong px-2 py-1.5 num text-[15px] focus:border-brand";

/** Seven rows, each closed or up to two ranges (times are the branch's local wall-clock). */
export function HoursEditor({
  initial,
  save: saveHours = saveHoursAction,
}: {
  initial: WorkingHours;
  /** Where the hours go; the branch's by default. */
  save?: (hours: WorkingHours) => Promise<SettingsResult>;
}) {
  const t = useTranslations("Settings.hours");
  const router = useRouter();
  type Day = (typeof WEEKDAYS)[number];
  const [source, setSource] = useState<Day>(WEEKDAYS[0]);
  const [targets, setTargets] = useState<Day[]>([]);
  const [hours, setHours] = useState<WorkingHours>(initial);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<SettingsResult | null>(null);
  const [saved, setSaved] = useState(false);

  function setRange(day: (typeof WEEKDAYS)[number], index: number, which: 0 | 1, value: string) {
    setSaved(false);
    setHours((h) => ({
      ...h,
      [day]: h[day].map((r, i) => (i === index ? (which === 0 ? [value, r[1]] : [r[0], value]) : r)),
    }));
  }

  function save() {
    startTransition(async () => {
      const res = await saveHours(hours);
      setResult(res);
      setSaved(res.ok);
      if (res.ok) router.refresh();
    });
  }

  const issue =
    result && !result.ok && result.error === "validation" ? Object.entries(result.fields)[0] : null;
  const known = ["timeInvalid", "endBeforeStart", "overlap", "tooManyRanges"];
  const problem =
    result && !result.ok
      ? result.error === "validation"
        ? t(`errors.${known.includes(issue?.[1] ?? "") ? issue![1] : "invalid"}`, {
            day: issue ? t(`days.${issue[0]}`) : "",
          })
        : t(`errors.${result.error}`)
      : null;

  return (
    <div>
      <details className="mb-4 rounded-card border border-line bg-surface p-3">
        <summary className="cursor-pointer font-medium">{t("copyHours")}</summary>
        <label className="my-3 flex gap-3">
          {t("sourceDay")}
          <select
            value={source}
            onChange={(e) => {
              setSource(e.target.value as Day);
              setTargets([]);
            }}
          >
            {WEEKDAYS.map((day) => (
              <option key={day} value={day}>
                {t(`days.${day}`)}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-3">
          {WEEKDAYS.filter((d) => d !== source).map((d) => (
            <label key={d} className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={targets.includes(d)}
                onChange={(e) =>
                  setTargets(e.target.checked ? [...targets, d] : targets.filter((k) => k !== d))
                }
              />
              {t(`days.${d}`)}
            </label>
          ))}
        </div>
        <button
          type="button"
          className="min-h-11 text-brand underline disabled:opacity-50"
          disabled={!targets.length}
          onClick={() => {
            setHours((h) => {
              const next = { ...h };
              for (const d of targets) next[d] = structuredClone(h[source]);
              return next;
            });
            setSaved(false);
            setResult(null);
            setTargets([]);
          }}
        >
          {t("applyDays")}
        </button>
      </details>
      <ul className="divide-y divide-line-soft rounded-card border border-line bg-surface">
        {WEEKDAYS.map((day) => {
          const ranges = hours[day];
          const open = ranges.length > 0;
          return (
            <li
              key={day}
              className="grid min-h-14 items-center gap-x-6 gap-y-2 px-4 py-3 lg:max-xl:grid-cols-[auto_auto] lg:max-xl:justify-start xl:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)]"
            >
              <label className="flex items-center gap-3 lg:max-xl:col-span-2">
                <input
                  type="checkbox"
                  checked={open}
                  className="size-4"
                  onChange={(e) => {
                    setSaved(false);
                    setHours((h) => ({ ...h, [day]: e.target.checked ? [["09:00", "17:00"]] : [] }));
                  }}
                />
                <span className={`text-[16px] ${open ? "font-medium" : "text-muted"}`}>
                  {t(`days.${day}`)}
                </span>
              </label>
              {open ? (
                <>
                  {[0, 1].map((i) => {
                    const r = ranges[i];
                    if (!r) {
                      return (
                        <div key={i}>
                          <button
                            type="button"
                            onClick={() => {
                              setSaved(false);
                              setHours((h) => ({ ...h, [day]: [...h[day], ["17:00", "20:00"]] }));
                            }}
                            className="text-[14px] text-muted hover:text-ink"
                          >
                            + {t("addRange")}
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div key={i} className="flex items-center gap-2" dir="ltr">
                        <input
                          type="time"
                          aria-label={`${t(`days.${day}`)} ${t("from")}`}
                          value={r[0]}
                          onChange={(e) => setRange(day, i, 0, e.target.value)}
                          className={time}
                        />
                        <span aria-hidden className="text-muted">
                          –
                        </span>
                        <input
                          type="time"
                          aria-label={`${t(`days.${day}`)} ${t("to")}`}
                          value={r[1]}
                          onChange={(e) => setRange(day, i, 1, e.target.value)}
                          className={time}
                        />
                        {i === 1 && (
                          <button
                            type="button"
                            aria-label={t("removeRange")}
                            onClick={() => {
                              setSaved(false);
                              setHours((h) => ({ ...h, [day]: h[day].slice(0, 1) }));
                            }}
                            className="px-1 text-muted hover:text-ink"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </>
              ) : (
                <span className="text-[14px] text-muted lg:col-span-2">{t("closed")}</span>
              )}
            </li>
          );
        })}
      </ul>
      {problem && (
        <p role="alert" className="mt-4 rounded-control bg-red-bg px-3 py-2 text-[14px] text-red-text">
          {problem}
        </p>
      )}
      <div className="sticky bottom-[var(--tabbar)] md:bottom-0 mt-5 -mx-4 flex items-center gap-3 border-t border-line bg-surface-3 px-4 py-3 sm:mx-0 sm:px-0">
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="rounded-button bg-brand px-5 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
        >
          {pending ? t("saving") : t("save")}
        </button>
        {saved && (
          <span role="status" className="text-[14px] text-good-text">
            {t("saved")}
          </span>
        )}
      </div>
    </div>
  );
}
