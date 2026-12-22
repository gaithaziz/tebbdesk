import { describe, expect, it } from "vitest";
import { localToUtc } from "@/lib/tz";
import { applyQuietHours, planFollowUp, planReminder } from "./schedule";
import { DEFAULT_MESSAGING, messagingSchema, readMessaging, type Messaging } from "./settings";

const at = (day: string, hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return localToUtc(day, h * 60 + m);
};
const base = (patch: (m: Messaging) => void = () => {}): Messaging => {
  const m = structuredClone(DEFAULT_MESSAGING);
  patch(m);
  return m;
};

describe("quiet hours", () => {
  const q = { from: "21:00", to: "08:00" };
  it("leaves a daytime moment alone", () => {
    expect(applyQuietHours(at("2030-01-07", "16:00"), q)).toEqual(at("2030-01-07", "16:00"));
  });
  it("moves an evening moment to the next morning", () => {
    expect(applyQuietHours(at("2030-01-07", "22:30"), q)).toEqual(at("2030-01-08", "08:00"));
  });
  it("moves a small-hours moment to the same morning", () => {
    expect(applyQuietHours(at("2030-01-07", "03:15"), q)).toEqual(at("2030-01-07", "08:00"));
  });
  it("ignores an empty window", () => {
    const t = at("2030-01-07", "23:00");
    expect(applyQuietHours(t, { from: "08:00", to: "08:00" })).toEqual(t);
  });
});

describe("reminder timing", () => {
  const now = at("2030-01-01", "10:00");
  const booked = at("2030-01-01", "09:00");
  it("a day before at 16:00 by default", () => {
    const plan = planReminder(at("2030-01-07", "10:00"), booked, "first", base(), now);
    expect(plan).toEqual({ dueAt: at("2030-01-06", "16:00") });
  });
  it("hours before", () => {
    const m = base((x) => (x.reminder.first = { kind: "hours", hours: 3 }));
    expect(planReminder(at("2030-01-07", "15:00"), booked, "first", m, now)).toEqual({
      dueAt: at("2030-01-07", "12:00"),
    });
  });
  it("a second reminder only when chosen", () => {
    expect(planReminder(at("2030-01-07", "15:00"), booked, "second", base(), now)).toEqual({ skip: "off" });
    const m = base((x) => (x.reminder.second = 2));
    expect(planReminder(at("2030-01-07", "15:00"), booked, "second", m, now)).toEqual({
      dueAt: at("2030-01-07", "13:00"),
    });
  });
  it("a visit booked after the slot's moment skips it", () => {
    const late = at("2030-01-06", "17:00");
    expect(planReminder(at("2030-01-07", "10:00"), late, "first", base(), now)).toEqual({
      skip: "booked_late",
    });
  });
  it("quiet hours that push it past the visit skip it", () => {
    // 2 hours before a 08:20 visit is 06:20: quiet until 08:00, which is under 30 minutes before the visit.
    const m = base((x) => (x.reminder.first = { kind: "hours", hours: 2 }));
    expect(planReminder(at("2030-01-07", "08:20"), booked, "first", m, now)).toEqual({ skip: "too_late" });
  });
  it("quiet hours that still leave time move it", () => {
    const m = base((x) => (x.reminder.first = { kind: "hours", hours: 3 }));
    expect(planReminder(at("2030-01-07", "10:00"), booked, "first", m, now)).toEqual({
      dueAt: at("2030-01-07", "08:00"),
    });
  });
  it("off when switched off", () => {
    const m = base((x) => (x.reminder.enabled = false));
    expect(planReminder(at("2030-01-07", "10:00"), booked, "first", m, now)).toEqual({ skip: "off" });
  });
});

describe("follow-up timing", () => {
  it("is off by default", () => {
    expect(planFollowUp(at("2030-01-07", "11:00"), base())).toEqual({ skip: "off" });
  });
  it("an hour after the visit", () => {
    const m = base((x) => (x.followup.enabled = true));
    expect(planFollowUp(at("2030-01-07", "11:00"), m)).toEqual({ dueAt: at("2030-01-07", "12:00") });
  });
  it("the next morning", () => {
    const m = base((x) => {
      x.followup.enabled = true;
      x.followup.delay = { kind: "nextMorning" };
    });
    expect(planFollowUp(at("2030-01-07", "11:00"), m)).toEqual({ dueAt: at("2030-01-08", "09:00") });
  });
  it("an evening visit's follow-up waits for the morning", () => {
    const m = base((x) => (x.followup.enabled = true));
    expect(planFollowUp(at("2030-01-07", "20:30"), m)).toEqual({ dueAt: at("2030-01-08", "08:00") });
  });
});

describe("messaging settings", () => {
  it("fill every default for an empty clinic", () => {
    const m = readMessaging({});
    expect(m.reminder.enabled).toBe(true);
    expect(m.followup.enabled).toBe(false);
    expect(m.followup.amount).toBe("never");
  });
  it("fall back to the defaults when the saved value is damaged", () => {
    expect(readMessaging({ messaging: { reminder: { first: { kind: "days", days: 9 } } } })).toEqual(
      DEFAULT_MESSAGING,
    );
  });
  it("refuse a time that makes no sense", () => {
    expect(
      messagingSchema.safeParse({ reminder: { sendAt: "25:00" }, followup: {}, quietHours: {} }).success,
    ).toBe(false);
  });
});
