import type { AppointmentStatus } from "@/server/db/schema";

/** docs/DOMAIN.md › State machines › Appointment. The only place transitions are defined. */
export type AppointmentAction =
  "confirm" | "arrive" | "call_in" | "end_session" | "cancel" | "no_show" | "leave" | "undo";

const TRANSITIONS: Record<AppointmentAction, Partial<Record<AppointmentStatus, AppointmentStatus>>> = {
  confirm: { booked: "confirmed" },
  arrive: { booked: "arrived", confirmed: "arrived" },
  call_in: { arrived: "in_session" },
  end_session: { in_session: "completed" },
  cancel: { booked: "cancelled", confirmed: "cancelled" },
  no_show: { booked: "no_show", confirmed: "no_show" },
  // The patient checked in, then left without being seen.
  leave: { arrived: "cancelled" },
  // One step back after a mistake, the same day only (`undoFlow`; a confirmed visit goes back to confirmed).
  undo: { arrived: "booked", in_session: "arrived", completed: "in_session", no_show: "booked" },
};

/** The status after `action`, or null when the transition isn't allowed. */
export function nextStatus(current: AppointmentStatus, action: AppointmentAction): AppointmentStatus | null {
  return TRANSITIONS[action][current] ?? null;
}

/** Statuses that occupy the practitioner's time (matches the DB exclusion constraint). */
export const ACTIVE_STATUSES: readonly AppointmentStatus[] = [
  "booked",
  "confirmed",
  "arrived",
  "in_session",
  "completed",
];

/** Only appointments that haven't started can be moved to another time. */
export function canMove(status: AppointmentStatus): boolean {
  return status === "booked" || status === "confirmed";
}

/** "Unconfirmed": still `booked` and less than 24 hours before its start (shown amber). */
export function isUnconfirmed(status: AppointmentStatus, startsAt: Date, now: Date): boolean {
  return status === "booked" && startsAt.getTime() - now.getTime() < 24 * 60 * 60 * 1000;
}
