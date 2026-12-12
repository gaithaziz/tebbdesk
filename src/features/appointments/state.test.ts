import { describe, expect, it } from "vitest";
import type { AppointmentStatus } from "@/server/db/schema";
import { canMove, isUnconfirmed, nextStatus, type AppointmentAction } from "./state";

const STATUSES: AppointmentStatus[] = [
  "booked",
  "confirmed",
  "arrived",
  "in_session",
  "completed",
  "cancelled",
  "no_show",
];
const ACTIONS: AppointmentAction[] = [
  "confirm",
  "arrive",
  "call_in",
  "end_session",
  "cancel",
  "no_show",
  "leave",
  "undo",
];

const ALLOWED: Record<string, AppointmentStatus> = {
  "confirm:booked": "confirmed",
  "arrive:booked": "arrived",
  "arrive:confirmed": "arrived",
  "call_in:arrived": "in_session",
  "end_session:in_session": "completed",
  "cancel:booked": "cancelled",
  "cancel:confirmed": "cancelled",
  "no_show:booked": "no_show",
  "no_show:confirmed": "no_show",
  "leave:arrived": "cancelled",
  "undo:arrived": "booked",
  "undo:in_session": "arrived",
  "undo:completed": "in_session",
  "undo:no_show": "booked",
};

describe("nextStatus", () => {
  for (const action of ACTIONS) {
    for (const status of STATUSES) {
      const expected = ALLOWED[`${action}:${status}`] ?? null;
      it(`${action} from ${status} → ${expected ?? "refused"}`, () => {
        expect(nextStatus(status, action)).toBe(expected);
      });
    }
  }
});

describe("canMove", () => {
  it("only before the visit starts", () => {
    expect(STATUSES.filter(canMove)).toEqual(["booked", "confirmed"]);
  });
});

describe("isUnconfirmed", () => {
  const now = new Date("2026-11-29T08:00:00Z");
  it("is booked and starts within 24h", () => {
    expect(isUnconfirmed("booked", new Date("2026-11-30T07:59:00Z"), now)).toBe(true);
    expect(isUnconfirmed("booked", new Date("2026-11-30T08:01:00Z"), now)).toBe(false);
    expect(isUnconfirmed("confirmed", new Date("2026-11-29T09:00:00Z"), now)).toBe(false);
  });
});
