"use server";

import type { BundleView } from "@/features/bundles/service";
import { z } from "zod";
import { listRooms } from "@/features/calendar/service";
import { clinicalAccess } from "@/features/clinical/service";
import { withTenant } from "@/server/db";
import { runStaff, type StaffActor } from "@/server/action";
import {
  cancelAppointment,
  cancelSeriesFrom,
  confirmAppointment,
  createAppointment,
  createSchedule,
  createWalkIn,
  leaveWithoutVisit,
  undoFlow,
  findSlots,
  flowAppointment,
  getAppointment,
  getBookingOptions,
  markNoShow,
  moveAppointment,
  packageHint,
  previewSchedule,
  searchPatientsForBooking,
  type PatientHit,
  type PractitionerOption,
  type ServiceOption,
} from "./service";
import { SCHEDULE_MAX_SESSIONS, SCHEDULE_MAX_WEEKS } from "./schedule";

export type BookingOptions = {
  services: ServiceOption[];
  bundles: BundleView[];
  practitioners: PractitionerOption[];
  rooms: { id: string; name: string }[];
};
export type SlotDto = { practitionerId: string; start: string; end: string };

const run = <T>(fn: (a: StaffActor) => Promise<T>) => runStaff("appointments", fn);
const runRead = <T>(fn: (a: StaffActor) => Promise<T>) => runStaff("appointments", fn, { write: false });

const iso = z.iso.datetime();

export async function getBookingOptionsAction() {
  return runRead(async (a) => ({
    ok: true as const,
    ...(await withTenant(a.clinicId, async (tx) => ({
      ...(await getBookingOptions(tx, a)),
      rooms: await listRooms(tx, a),
    }))),
  }));
}

export async function searchPatientsAction(q: unknown) {
  const parsed = z.string().max(100).safeParse(q);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runRead(async (a) =>
    withTenant(a.clinicId, async (tx) => {
      const found = (await searchPatientsForBooking(tx, a, parsed.data)) satisfies PatientHit[];
      const hits: (PatientHit & { opensRecord: boolean })[] = [];
      // Whether this person may read that patient's record: where the quick search opens.
      for (const hit of found)
        hits.push({ ...hit, opensRecord: await clinicalAccess(tx, a, hit.id, "read") });
      return { ok: true as const, hits };
    }),
  );
}

/** One appointment with what its window needs. A doctor only gets their own. */
export async function getAppointmentAction(id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runRead(async (a) =>
    withTenant(a.clinicId, async (tx) => {
      const appointment = await getAppointment(tx, a, parsed.data);
      if (!appointment) return { ok: false as const, error: "not_found" as const };
      return {
        ok: true as const,
        appointment,
        rooms: await listRooms(tx, a),
        practitioners: (await getBookingOptions(tx, a)).practitioners,
      };
    }),
  );
}

const slotsInput = z.object({
  serviceId: z.uuid(),
  extraServiceIds: z.array(z.uuid()).max(5).optional(),
  practitionerId: z.uuid().optional(),
  from: iso.optional(),
});

export async function findSlotsAction(input: unknown) {
  const parsed = slotsInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runRead(async (a) => {
    const slots = await withTenant(a.clinicId, (tx) =>
      findSlots(tx, a, {
        serviceId: parsed.data.serviceId,
        extraServiceIds: parsed.data.extraServiceIds,
        practitionerId: parsed.data.practitionerId,
        from: parsed.data.from ? new Date(parsed.data.from) : undefined,
      }),
    );
    return {
      ok: true as const,
      slots: slots.map((s): SlotDto => ({
        practitionerId: s.practitionerId,
        start: s.start.toISOString(),
        end: s.end.toISOString(),
      })),
    };
  });
}

const createInput = z.object({
  patientId: z.uuid(),
  serviceId: z.uuid(),
  extraServiceIds: z.array(z.uuid()).max(5).optional(),
  bundleId: z.uuid().nullish(),
  practitionerId: z.uuid(),
  startsAt: iso,
  note: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((v) => v || null),
  reminderOptIn: z.boolean().default(true),
  roomId: z.uuid().nullish(),
  overrideBlock: z.boolean().optional(),
  overrideRoom: z.boolean().optional(),
});

export async function createAppointmentAction(input: unknown) {
  const parsed = createInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) =>
    withTenant(a.clinicId, (tx) =>
      createAppointment(tx, a, { ...parsed.data, startsAt: new Date(parsed.data.startsAt) }),
    ),
  );
}

const moveInput = z.object({
  id: z.uuid(),
  startsAt: iso,
  practitionerId: z.uuid().optional(),
  roomId: z.uuid().nullish(),
  overrideBlock: z.boolean().optional(),
  overrideRoom: z.boolean().optional(),
});

export async function moveAppointmentAction(input: unknown) {
  const parsed = moveInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) =>
    withTenant(a.clinicId, (tx) =>
      moveAppointment(tx, a, parsed.data.id, {
        startsAt: new Date(parsed.data.startsAt),
        practitionerId: parsed.data.practitionerId,
        roomId: parsed.data.roomId,
        overrideBlock: parsed.data.overrideBlock,
        overrideRoom: parsed.data.overrideRoom,
      }),
    ),
  );
}

export async function cancelAppointmentAction(id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) => withTenant(a.clinicId, (tx) => cancelAppointment(tx, a, parsed.data)));
}

export async function markNoShowAction(id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) => withTenant(a.clinicId, (tx) => markNoShow(tx, a, parsed.data)));
}

export async function flowAction(id: unknown, action: unknown) {
  const parsed = z
    .object({ id: z.uuid(), action: z.enum(["arrive", "call_in", "end_session"]) })
    .safeParse({ id, action });
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) =>
    withTenant(a.clinicId, (tx) => flowAppointment(tx, a, parsed.data.id, parsed.data.action)),
  );
}

/** Takes the last flow step back; `from` is the status the person saw. */
export async function undoFlowAction(id: unknown, from: unknown) {
  const parsed = z
    .object({ id: z.uuid(), from: z.enum(["arrived", "in_session", "completed", "no_show"]) })
    .safeParse({ id, from });
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) => withTenant(a.clinicId, (tx) => undoFlow(tx, a, parsed.data.id, parsed.data.from)));
}

export async function leaveWithoutVisitAction(id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) => withTenant(a.clinicId, (tx) => leaveWithoutVisit(tx, a, parsed.data)));
}

export async function confirmAppointmentAction(id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) => withTenant(a.clinicId, (tx) => confirmAppointment(tx, a, parsed.data)));
}

const scheduleRule = {
  days: z
    .array(
      z.object({
        day: z.enum(["sun", "mon", "tue", "wed", "thu", "fri", "sat"]),
        minutes: z.number().int().min(0).max(1439),
      }),
    )
    .max(7),
  end: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("weeks"), weeks: z.number().int().min(1).max(SCHEDULE_MAX_WEEKS) }),
    z.object({ kind: z.literal("sessions"), sessions: z.number().int().min(1).max(SCHEDULE_MAX_SESSIONS) }),
    z.object({ kind: z.literal("until"), until: z.iso.date() }),
  ]),
};
const scheduleInput = createInput.extend({
  ...scheduleRule,
  skip: z.array(z.iso.date()).max(SCHEDULE_MAX_SESSIONS).default([]),
});
const previewInput = createInput
  .omit({ patientId: true, note: true, reminderOptIn: true })
  .extend(scheduleRule);

/** The visits a schedule would book, each with its clash (as ISO times), before anything is saved. */
export async function previewScheduleAction(input: unknown) {
  const parsed = previewInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return runRead(async (a) => {
    const res = await withTenant(a.clinicId, (tx) =>
      previewSchedule(tx, a, { ...parsed.data, startsAt: new Date(parsed.data.startsAt) }),
    );
    if (!res.ok) return res;
    return {
      ok: true as const,
      visits: res.visits.map((v) => ({ ...v, startsAt: v.startsAt.toISOString() })),
    };
  });
}

/** Books a schedule: returns what was placed and what couldn't be (as ISO times), never forcing the rest. */
export async function createScheduleAction(input: unknown) {
  const parsed = scheduleInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run(async (a) => {
    const res = await withTenant(a.clinicId, (tx) =>
      createSchedule(tx, a, { ...parsed.data, startsAt: new Date(parsed.data.startsAt) }),
    );
    if (!res.ok) return res;
    return {
      ok: true as const,
      id: res.placed[0].id,
      placed: res.placed.length,
      failed: res.failed.map((f) => ({
        startsAt: f.startsAt.toISOString(),
        error: f.error,
        reason: f.reason,
      })),
    };
  });
}

const walkInInput = z.object({
  patientId: z.uuid(),
  serviceId: z.uuid(),
  extraServiceIds: z.array(z.uuid()).max(5).optional(),
  practitionerId: z.uuid().optional(),
  roomId: z.uuid().nullish(),
});

export async function walkInAction(input: unknown) {
  const parsed = walkInInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) => withTenant(a.clinicId, (tx) => createWalkIn(tx, a, parsed.data)));
}

export async function cancelSeriesAction(id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { ok: false as const, error: "invalid" as const };
  return run((a) => withTenant(a.clinicId, (tx) => cancelSeriesFrom(tx, a, parsed.data)));
}

export async function packageHintAction(raw: unknown) {
  const p = z.object({ patientId: z.uuid(), serviceId: z.uuid() }).safeParse(raw);
  if (!p.success) return { ok: false as const, error: "invalid" as const };
  return runRead(async (a) => ({
    ok: true as const,
    hint: await withTenant(a.clinicId, (tx) => packageHint(tx, a, p.data.patientId, p.data.serviceId)),
  }));
}
