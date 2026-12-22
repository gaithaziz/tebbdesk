import { addDays, dateKeyOf, localToUtc, minutesOfDay, parseHm } from "@/lib/tz";
import { NEXT_MORNING_AT, type Messaging } from "./settings";

/** Pure timing rules for automatic messages (docs/WHATSAPP-AUTOMATION-PLAN.md §7.1). All times are Asia/Amman. */

const MIN = 60_000;
/** A reminder that would land closer to the visit than this is not sent. */
export const TOO_CLOSE_MINUTES = 30;

/** Moves a time that falls inside the quiet hours to the moment they end. Handles a window across midnight. */
export function applyQuietHours(at: Date, quiet: Messaging["quietHours"]): Date {
  const from = parseHm(quiet.from);
  const to = parseHm(quiet.to);
  if (from === to) return at;
  const m = minutesOfDay(at);
  const inside = from < to ? m >= from && m < to : m >= from || m < to;
  if (!inside) return at;
  const day = dateKeyOf(at);
  // The window ends today (morning side) or tomorrow (evening side, when it crosses midnight).
  const endDay = from < to || m < to ? day : addDays(day, 1);
  return localToUtc(endDay, to);
}

type Slot = "first" | "second";

/** When the slot's message would go out before quiet hours, or null when the slot is not used. */
export function rawReminderTime(startsAt: Date, slot: Slot, m: Messaging): Date | null {
  if (slot === "second")
    return m.reminder.second === null ? null : new Date(startsAt.getTime() - m.reminder.second * 60 * MIN);
  const f = m.reminder.first;
  if (f.kind === "hours") return new Date(startsAt.getTime() - f.hours * 60 * MIN);
  return localToUtc(addDays(dateKeyOf(startsAt), -f.days), parseHm(m.reminder.sendAt));
}

export type Plan = { dueAt: Date } | { skip: "too_late" | "booked_late" | "off" };

/**
 * When a reminder should go out, or why it should not. `bookedAt` is when the visit was booked: a visit booked after the
 * slot's moment has no earlier reminder to send ("booked_late"); one pushed past the visit by quiet hours is "too_late".
 */
export function planReminder(startsAt: Date, bookedAt: Date, slot: Slot, m: Messaging, now: Date): Plan {
  if (!m.reminder.enabled) return { skip: "off" };
  const raw = rawReminderTime(startsAt, slot, m);
  if (!raw) return { skip: "off" };
  if (bookedAt.getTime() > raw.getTime()) return { skip: "booked_late" };
  const dueAt = applyQuietHours(raw, m.quietHours);
  if (dueAt.getTime() > startsAt.getTime() - TOO_CLOSE_MINUTES * MIN) return { skip: "too_late" };
  if (startsAt.getTime() <= now.getTime()) return { skip: "too_late" };
  return { dueAt };
}

/** When the follow-up goes out, from the moment the visit ended. */
export function planFollowUp(endedAt: Date, m: Messaging): Plan {
  if (!m.followup.enabled) return { skip: "off" };
  const d = m.followup.delay;
  const raw =
    d.kind === "hours"
      ? new Date(endedAt.getTime() + d.hours * 60 * MIN)
      : localToUtc(addDays(dateKeyOf(endedAt), 1), parseHm(NEXT_MORNING_AT));
  return { dueAt: applyQuietHours(raw, m.quietHours) };
}

/** How long to wait before retry number `attempts` (1, 2, 3…): 2, 4, 8 minutes. */
export const retryDelayMs = (attempts: number) => 2 ** attempts * MIN;
export const MAX_ATTEMPTS = 3;
