import { addDays, addMonths, dayBounds, isDateKey } from "@/lib/tz";

export type Period = { start: string; end: string };
export function parsePeriod(start: unknown, end: unknown, today: string): Period | undefined {
  if (
    typeof start !== "string" ||
    typeof end !== "string" ||
    !isDateKey(start) ||
    !isDateKey(end) ||
    start < "0100-01-01" ||
    end < start ||
    end > today
  )
    return;
  return { start, end };
}
export function bounds(month: string, period?: Period) {
  const first = period?.start ?? month + "-01";
  const after = period ? addDays(period.end, 1) : addMonths(first, 1);
  return { first, after, from: dayBounds(first).start, to: dayBounds(after).start };
}
