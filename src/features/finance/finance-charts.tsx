"use client";

import { useRef, useState } from "react";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatMonth, formatNumber } from "@/lib/format";

/**
 * Finance charts with a hover (and keyboard) read-out. Time always runs left to right, so each chart is `dir="ltr"`;
 * the tooltip text itself follows the page language. Every chart also has a screen-reader table of the same numbers.
 */

type Labels = { income: string; expenses: string; net: string; runningNet: string };

const W = 640;
const H = 220;
const PAD = { t: 12, r: 8, b: 26, l: 8 };

/** Rounds a maximum up to a tidy value so gridlines land on round numbers. */
function niceMax(v: number): number {
  if (v <= 0) return 1000;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= v) return m * mag;
  return 10 * mag;
}

function useIndex(n: number) {
  const [i, setI] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const at = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    const x = (clientX - r.left) / r.width;
    setI(Math.min(n - 1, Math.max(0, Math.floor(x * n))));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setI((cur) => {
      const base = cur ?? (e.key === "ArrowRight" ? -1 : n);
      return Math.min(n - 1, Math.max(0, base + (e.key === "ArrowRight" ? 1 : -1)));
    });
  };
  return { i, setI, ref, at, onKeyDown };
}

type Row = { key: string; label: string; incomeFils: number; expensesFils: number; extra?: string };

/** Paired income/expense columns over a time axis, a net line on top, and a tooltip for the column under the pointer. */
function Columns({
  rows,
  locale,
  labels,
  ariaLabel,
  tickEvery,
  running = false,
  runningRows = rows.length,
}: {
  rows: Row[];
  locale: Locale;
  labels: Labels;
  ariaLabel: string;
  tickEvery: number;
  /** Add a running-net line (daily chart). */
  running?: boolean;
  /** Draw that line only over the first n rows: days that haven't happened have no running net. */
  runningRows?: number;
}) {
  const { i, setI, ref, at, onKeyDown } = useIndex(rows.length);
  const m = (n: number) => formatMoney(n, locale);
  const max = niceMax(Math.max(1, ...rows.flatMap((r) => [r.incomeFils, r.expensesFils])));
  const cum: number[] = [];
  rows.reduce((s, r, k) => (cum[k] = s + r.incomeFils - r.expensesFils), 0);
  const cLo = Math.min(0, ...cum);
  const cHi = Math.max(1, ...cum);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const slot = iw / rows.length;
  const bw = Math.max(2, Math.min(14, slot * 0.34));
  const y = (v: number) => PAD.t + ih - (v / max) * ih;
  const cy = (v: number) => PAD.t + ih - ((v - cLo) / (cHi - cLo || 1)) * ih;
  const cx = (k: number) => PAD.l + slot * (k + 0.5);
  const line = cum
    .slice(0, runningRows)
    .map((v, k) => `${k ? "L" : "M"}${cx(k).toFixed(1)},${cy(v).toFixed(1)}`)
    .join(" ");
  const grid = [0, 0.25, 0.5, 0.75, 1];
  const cur = i === null ? null : rows[i];
  const pct = i === null ? 0 : Math.min(88, Math.max(12, ((i + 0.5) / rows.length) * 100));
  return (
    <div>
      <div
        ref={ref}
        dir="ltr"
        role="group"
        tabIndex={0}
        aria-label={ariaLabel}
        className="relative cursor-crosshair rounded-control outline-offset-2"
        onPointerMove={(e) => at(e.clientX)}
        onPointerDown={(e) => at(e.clientX)}
        onPointerLeave={() => setI(null)}
        onBlur={() => setI(null)}
        onKeyDown={onKeyDown}
      >
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" aria-hidden>
          {grid.map((g) => (
            <line
              key={g}
              x1={PAD.l}
              x2={W - PAD.r}
              y1={y(max * g)}
              y2={y(max * g)}
              stroke="var(--line)"
              strokeWidth="1"
              strokeDasharray={g === 0 ? undefined : "2 4"}
            />
          ))}
          {i !== null && (
            <rect x={PAD.l + slot * i} y={PAD.t} width={slot} height={ih} fill="var(--brand-tint)" />
          )}
          {rows.map((r, k) => (
            <g key={r.key} opacity={i === null || i === k ? 1 : 0.55}>
              <rect
                x={cx(k) - bw - 0.5}
                y={y(r.incomeFils)}
                width={bw}
                height={Math.max(r.incomeFils ? 2 : 0, PAD.t + ih - y(r.incomeFils))}
                rx="1.5"
                fill="var(--brand)"
              />
              <rect
                x={cx(k) + 0.5}
                y={y(r.expensesFils)}
                width={bw}
                height={Math.max(r.expensesFils ? 2 : 0, PAD.t + ih - y(r.expensesFils))}
                rx="1.5"
                fill="var(--line-strong)"
              />
              {(k % tickEvery === 0 || k === rows.length - 1) && (
                <text x={cx(k)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">
                  {formatNumber(Number(r.key.slice(-2)) || k + 1, locale)}
                </text>
              )}
            </g>
          ))}
          {running && (
            <>
              <path
                d={line}
                fill="none"
                stroke="var(--amber-text)"
                strokeWidth="1.75"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {i !== null && i < runningRows && (
                <circle cx={cx(i)} cy={cy(cum[i])} r="3.5" fill="var(--amber-text)" />
              )}
            </>
          )}
        </svg>
        {cur && i !== null && (
          <div
            role="status"
            className="pointer-events-none absolute top-1 z-10 min-w-40 -translate-x-1/2 rounded-control border border-line-strong bg-surface px-3 py-2 text-[13px] shadow-sm"
            style={{ left: `${pct}%` }}
          >
            <p className="num mb-1 font-semibold">{cur.label}</p>
            <p className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5">
                <i className="size-2 rounded-sm bg-brand" />
                {labels.income}
              </span>
              <span className="num font-medium">{m(cur.incomeFils)}</span>
            </p>
            <p className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5">
                <i className="size-2 rounded-sm bg-line-strong" />
                {labels.expenses}
              </span>
              <span className="num font-medium">{m(cur.expensesFils)}</span>
            </p>
            <p className="mt-1 flex items-center justify-between gap-4 border-t border-line pt-1">
              <span>{labels.net}</span>
              <span className="num font-medium" dir="ltr">
                {m(cur.incomeFils - cur.expensesFils)}
              </span>
            </p>
            {running && i < runningRows && (
              <p className="flex items-center justify-between gap-4 text-muted">
                <span>{labels.runningNet}</span>
                <span className="num" dir="ltr">
                  {m(cum[i])}
                </span>
              </p>
            )}
          </div>
        )}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
        <span className="flex items-center gap-1.5">
          <i className="size-2.5 rounded-sm bg-brand" />
          {labels.income}
        </span>
        <span className="flex items-center gap-1.5">
          <i className="size-2.5 rounded-sm bg-line-strong" />
          {labels.expenses}
        </span>
        {running && (
          <span className="flex items-center gap-1.5">
            <i className="h-0.5 w-3" style={{ background: "var(--amber-text)" }} />
            {labels.runningNet}
          </span>
        )}
      </p>
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              <td>{m(r.incomeFils)}</td>
              <td>{m(r.expensesFils)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Each day of the month: income and expenses as columns, with the month's running net as a line. */
export function DailyChart({
  month,
  days,
  today,
  locale,
  labels,
  ariaLabel,
}: {
  month: string;
  days: { day: number; incomeFils: number; expensesFils: number }[];
  /** Today's day number when `month` is still running. */
  today?: number;
  locale: Locale;
  labels: Labels;
  ariaLabel: string;
}) {
  return (
    <Columns
      rows={days.map((d) => ({
        key: `${month}-${String(d.day).padStart(2, "0")}`,
        label: formatDate(new Date(`${month}-${String(d.day).padStart(2, "0")}T12:00:00Z`), locale),
        incomeFils: d.incomeFils,
        expensesFils: d.expensesFils,
      }))}
      locale={locale}
      labels={labels}
      ariaLabel={ariaLabel}
      tickEvery={days.length > 20 ? 3 : 2}
      running
      runningRows={today}
    />
  );
}

/** The last 12 months. */
export function YearChart({
  series,
  locale,
  labels,
  ariaLabel,
}: {
  series: { month: string; incomeFils: number; expensesFils: number }[];
  locale: Locale;
  labels: Labels;
  ariaLabel: string;
}) {
  return (
    <Columns
      rows={series.map((p) => ({
        key: p.month,
        label: formatMonth(new Date(`${p.month}-15T12:00:00Z`), locale),
        incomeFils: p.incomeFils,
        expensesFils: p.expensesFils,
      }))}
      locale={locale}
      labels={labels}
      ariaLabel={ariaLabel}
      tickEvery={1}
    />
  );
}

const SHADES = [
  "var(--brand)",
  "color-mix(in srgb, var(--brand) 70%, var(--surface))",
  "color-mix(in srgb, var(--brand) 45%, var(--surface))",
  "color-mix(in srgb, var(--brand) 25%, var(--surface))",
  "var(--line-strong)",
  "var(--faint)",
];

/** A split of a total (payment methods, expense categories): a stacked bar and a list; hover either to see its share. */
export function Breakdown({
  parts,
  locale,
  empty,
  ariaLabel,
}: {
  parts: { key: string; label: string; fils: number }[];
  locale: Locale;
  empty: string;
  ariaLabel: string;
}) {
  const [hot, setHot] = useState<string | null>(null);
  const total = parts.reduce((s, p) => s + p.fils, 0);
  if (total === 0) return <p className="text-muted">{empty}</p>;
  const pct = (f: number) => Math.round((f / total) * 100);
  return (
    <div>
      <div
        dir="ltr"
        role="img"
        aria-label={ariaLabel}
        className="flex h-3 overflow-hidden rounded-full bg-surface-2"
        onPointerLeave={() => setHot(null)}
      >
        {parts.map((p, k) => (
          <span
            key={p.key}
            title={`${p.label}: ${formatMoney(p.fils, locale)} · ${formatNumber(pct(p.fils), locale)}%`}
            onPointerEnter={() => setHot(p.key)}
            className="h-full transition-opacity"
            style={{
              width: `${(p.fils / total) * 100}%`,
              background: SHADES[Math.min(k, SHADES.length - 1)],
              opacity: hot && hot !== p.key ? 0.4 : 1,
            }}
          />
        ))}
      </div>
      <ul className="mt-3 flex flex-col gap-1">
        {parts.map((p, k) => (
          <li
            key={p.key}
            onPointerEnter={() => setHot(p.key)}
            onPointerLeave={() => setHot(null)}
            className={`flex items-center justify-between gap-3 rounded-control px-2 py-1 text-[15px] ${hot === p.key ? "bg-brand-tint" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <i
                className="size-2.5 shrink-0 rounded-sm"
                style={{ background: SHADES[Math.min(k, SHADES.length - 1)] }}
              />
              <span className="truncate">{p.label}</span>
            </span>
            <span className="num flex shrink-0 items-baseline gap-2">
              <span className="text-[13px] text-muted" dir="ltr">
                {formatNumber(pct(p.fils), locale)}%
              </span>
              <span className="font-medium">{formatMoney(p.fils, locale)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
