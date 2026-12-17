import { describe, expect, it } from "vitest";
import type { AppointmentView } from "@/features/appointments/service";
import { personalVisit, buildToday, waitingMinutes } from "./summary";

const now = new Date("2026-11-29T08:00:00Z");
const appt = (
  id: string,
  status: AppointmentView["status"],
  startMin: number,
  arrivedMinAgo?: number,
): AppointmentView => ({
  id,
  status,
  startsAt: new Date(now.getTime() + startMin * 60_000),
  endsAt: new Date(now.getTime() + (startMin + 30) * 60_000),
  practitionerId: "d1",
  roomId: null,
  seriesId: null,
  pendingApproval: false,
  seriesPosition: null,
  patient: { id: "p" + id, nameAr: id, nameEn: null, phone: "+962790000000", fileNo: 1, allergies: [] },
  service: { id: "s", nameAr: "خدمة", nameEn: null },
  note: null,
  checkedOutAt: null,
  arrivedAt: arrivedMinAgo === undefined ? null : new Date(now.getTime() - arrivedMinAgo * 60_000),
});

describe("buildToday", () => {
  const list = [
    appt("c2", "confirmed", 60),
    appt("c1", "booked", 10),
    appt("w1", "arrived", -20, 5),
    appt("w2", "arrived", -40, 22),
    appt("s1", "in_session", -10),
    appt("d1", "completed", -90),
    appt("n1", "no_show", -120),
  ];
  const t = buildToday(list, now);

  it("splits into the four columns, each ordered sensibly", () => {
    expect(t.columns.coming.map((a) => a.id)).toEqual(["c1", "c2"]);
    expect(t.columns.waiting.map((a) => a.id)).toEqual(["w2", "w1"]); // longest wait first
    expect(t.columns.withDoctor.map((a) => a.id)).toEqual(["s1"]);
    expect(t.columns.toPay.map((a) => a.id)).toEqual(["d1"]);
  });

  it("counts every state for the segmented bar", () => {
    expect(t.counts).toEqual({ coming: 2, waiting: 2, withDoctor: 1, done: 1, noShow: 1, total: 7 });
  });

  it("finds the longest wait from arrived_at and flags it amber over 15 min", () => {
    expect(t.longestWait).toEqual({ id: "w2", minutes: 22, amber: true });
    expect(buildToday([appt("w", "arrived", 0, 15)], now).longestWait?.amber).toBe(false); // exactly 15 is not over
    expect(buildToday([appt("w", "arrived", 0, 16)], now).longestWait?.amber).toBe(true);
  });

  it("has no longest wait when nobody waits", () => {
    expect(buildToday([appt("c", "booked", 5)], now).longestWait).toBeNull();
  });
});

describe("buildToday with billing", () => {
  it("lists only completed visits whose patient still owes in «للدفع»", () => {
    const list = [appt("a", "completed", -60), appt("b", "completed", -30)];
    const t = buildToday(list, now, 15, new Set(["pb"]));
    expect(t.columns.toPay.map((x) => x.id)).toEqual(["b"]);
    expect(t.counts.done).toBe(2); // both visits are finished
  });
});

describe("buildToday after checkout", () => {
  it("drops a visit reception has already dealt with, even when part of the bill stays as a debt", () => {
    const list = [{ ...appt("a", "completed", -60), checkedOutAt: now }, appt("b", "completed", -30)];
    const t = buildToday(list, now, 15, new Set(["pa", "pb"]));
    expect(t.columns.toPay.map((x) => x.id)).toEqual(["b"]);
  });
});

describe("waitingMinutes", () => {
  it("rounds down and never goes negative", () => {
    expect(waitingMinutes(new Date(now.getTime() - 119_000), now)).toBe(1);
    expect(waitingMinutes(new Date(now.getTime() + 60_000), now)).toBe(0);
    expect(waitingMinutes(null, now)).toBe(0);
  });
});

it("excludes unapproved bookings and prioritizes only the signed-in practitioner's active and waiting visits", () => {
  const visits = [
    { ...appt("pending", "booked", 1), pendingApproval: true },
    { ...appt("other", "arrived", 0, 35), practitionerId: "d2" },
    appt("next", "confirmed", 15),
    appt("short", "arrived", 0, 4),
    appt("long", "arrived", 0, 20),
    appt("active", "in_session", -10),
  ];
  const { columns } = buildToday(visits, now);
  expect(columns.coming.map((a) => a.id)).toEqual(["next"]);
  expect(personalVisit(columns, "d1", now)?.id).toBe("active");
  expect(personalVisit({ ...columns, withDoctor: [] }, "d1", now)?.id).toBe("long");
  expect(personalVisit(columns, "d3", now)).toBeUndefined();
  expect(personalVisit(columns, undefined, now)).toBeUndefined();
});
