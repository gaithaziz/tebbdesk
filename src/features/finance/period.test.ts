import { expect, it } from "vitest";
import { bounds, parsePeriod } from "./period";

it("includes the whole final Amman day even across a year boundary", () => {
  const period = parsePeriod("2025-12-31", "2026-01-01", "2026-01-01");
  expect(period).toBeDefined();
  const { from, to } = bounds("2026-01", period);
  expect(from.toISOString()).toBe("2025-12-30T21:00:00.000Z");
  expect(to.toISOString()).toBe("2026-01-01T21:00:00.000Z");
});

it("accepts one day and rejects incomplete, reversed, impossible or future dates", () => {
  const today = "2026-03-01";
  expect(parsePeriod(today, today, today)).toEqual({ start: today, end: today });
  expect(parsePeriod(undefined, today, today)).toBeUndefined();
  expect(parsePeriod(today, "2026-02-28", today)).toBeUndefined();
  expect(parsePeriod("2026-02-29", today, today)).toBeUndefined();
  expect(parsePeriod(today, "2026-03-02", today)).toBeUndefined();
});
