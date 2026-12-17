"use client";

import { useLocale, useTranslations } from "next-intl";
import { RemoveEntryButton } from "@/features/records/remove-controls";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatNumber, formatDate } from "@/lib/format";
import { addFindingAction } from "./actions";
import { REGIONS, type Region } from "./regions";
import { activeFindings, type FindingEntry } from "./state";

const KINDS = ["pain", "injury", "swelling", "limitation", "other"] as const;

function Figure({
  view,
  regions,
  active,
  selected,
  onPick,
  label,
}: {
  view: "front" | "back";
  regions: Region[];
  active: Map<string, FindingEntry[]>;
  selected: string | null;
  onPick: (k: string) => void;
  label: string;
}) {
  const t = useTranslations("Body");
  return (
    <figure className="flex flex-col items-center gap-1">
      <svg viewBox="0 0 100 184" role="group" aria-label={label} className="h-80 w-auto">
        {regions
          .filter((r) => r.view === view)
          .map((r) => {
            const has = active.has(r.key);
            const common = {
              role: "button" as const,
              tabIndex: 0,
              "aria-label": `${t(`regions.${r.key}`)}${has ? `: ${t("hasFindings")}` : ""}`,
              "aria-pressed": selected === r.key,
              onClick: () => onPick(r.key),
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onPick(r.key);
                }
              },
              className: `cursor-pointer outline-none focus-visible:stroke-[2] ${has ? "fill-amber-bg stroke-amber-segment" : "fill-surface-2 stroke-line-strong"} ${selected === r.key ? "!stroke-brand" : ""} hover:fill-surface-3`,
              strokeWidth: selected === r.key ? 2 : 1,
            };
            return r.shape.kind === "rect" ? (
              <rect
                key={r.key}
                x={r.shape.x}
                y={r.shape.y}
                width={r.shape.w}
                height={r.shape.h}
                rx={3}
                {...common}
              />
            ) : (
              <ellipse
                key={r.key}
                cx={r.shape.cx}
                cy={r.shape.cy}
                rx={r.shape.rx}
                ry={r.shape.ry}
                {...common}
              />
            );
          })}
      </svg>
      <figcaption className="text-[13px] text-muted">{label}</figcaption>
    </figure>
  );
}

/** Front and back outlines with clickable regions; each region keeps a log of findings (pain, injury, swelling…). */
export function BodyChart({
  patientId,
  entries,
  canWrite,
  removable = [],
}: {
  patientId: string;
  entries: (Omit<FindingEntry, "createdAt"> & { createdAt: string })[];
  canWrite: boolean;
  /** Entries this person may remove. */
  removable?: string[];
}) {
  const t = useTranslations("Body");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const log: FindingEntry[] = entries.map((e) => ({ ...e, createdAt: new Date(e.createdAt) }));
  const active = activeFindings(log);
  const [region, setRegion] = useState<string | null>(null);
  const [f, setF] = useState({ kind: "pain", status: "active", note: "" });
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const history = region ? log.filter((e) => e.region === region).reverse() : [];
  const select = "rounded-button border border-line-strong bg-surface px-3 py-2";
  return (
    <div className="flex flex-col gap-5 xl:grid xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div dir="ltr" className="flex justify-center gap-8 rounded-card border border-line bg-surface p-4">
        <Figure
          view="front"
          regions={REGIONS}
          active={active}
          selected={region}
          onPick={setRegion}
          label={t("front")}
        />
        <Figure
          view="back"
          regions={REGIONS}
          active={active}
          selected={region}
          onPick={setRegion}
          label={t("back")}
        />
      </div>
      <aside className="rounded-card border border-line bg-surface p-4" aria-live="polite">
        {region === null ? (
          <p className="text-muted">{t("pick")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <h3 className="text-[16px] font-semibold">{t(`regions.${region}`)}</h3>
            {(active.get(region) ?? []).length === 0 ? (
              <p className="text-[14px] text-muted">{t("none")}</p>
            ) : (
              <ul className="flex flex-col gap-1 text-[15px]">
                {active.get(region)!.map((e) => (
                  <li key={e.id}>
                    {t(`kinds.${e.kind}`)}
                    {e.note ? ` · ${e.note}` : ""}
                  </li>
                ))}
              </ul>
            )}
            {canWrite && (
              <form
                className="flex flex-col gap-2 border-t border-line-soft pt-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  setError(null);
                  start(async () => {
                    const res = await addFindingAction({
                      patientId,
                      region,
                      kind: f.kind,
                      status: f.status,
                      note: f.note || null,
                    });
                    if (res.ok) {
                      setF({ ...f, note: "" });
                      router.refresh();
                    } else setError(t("errors.invalid"));
                  });
                }}
              >
                <select
                  aria-label={t("kind")}
                  value={f.kind}
                  onChange={(e) => setF({ ...f, kind: e.target.value })}
                  className={select}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`kinds.${k}`)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t("status")}
                  value={f.status}
                  onChange={(e) => setF({ ...f, status: e.target.value })}
                  className={select}
                >
                  <option value="active">{t("statuses.active")}</option>
                  <option value="resolved">{t("statuses.resolved")}</option>
                </select>
                <input
                  maxLength={200}
                  value={f.note}
                  onChange={(e) => setF({ ...f, note: e.target.value })}
                  aria-label={t("note")}
                  placeholder={t("note")}
                  className={select}
                />
                {error && (
                  <p role="alert" className="text-[14px] text-red-text-2">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={pending}
                  className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
                >
                  {t("add")}
                </button>
              </form>
            )}
            {history.length > 0 && (
              <details className="border-t border-line-soft pt-3">
                <summary className="cursor-pointer text-sm">
                  {t("history")} ({formatNumber(history.length, locale)})
                </summary>
                <ul className="mt-1 flex flex-col gap-0.5 text-[14px] text-muted">
                  {history.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center gap-x-2">
                      <span className="min-w-0 flex-1">
                        <span className="num">{formatDate(e.createdAt, locale)}</span> {t(`kinds.${e.kind}`)}{" "}
                        · {t(`statuses.${e.status}`)}
                        {e.note ? ` · ${e.note}` : ""}
                      </span>
                      {removable.includes(e.id) && <RemoveEntryButton kind="body_finding" id={e.id} />}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
