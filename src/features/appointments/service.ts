import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { audit } from "@/server/audit";
import { mainBranch } from "@/server/branch";
import type { Tx } from "@/server/db";
import {
  appointments,
  bundles,
  members,
  messages,
  packages,
  patients,
  rooms,
  services,
  users,
  type AppointmentSource,
  type AppointmentStatus,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/db/uuid";
import { blockedReason } from "@/features/calendar/blocks";
import { blockedIntervalsUnchecked, memberHoursMap } from "@/features/calendar/service";
import { can, grantOf } from "@/server/permissions/can";
import type { RoleKey } from "@/server/permissions/matrix";
import { patientSearchCondition, patientSearchOrder } from "@/features/patients/service";
import { canSearch } from "@/lib/fold";
import { dateKeyOf, dayBounds, localToUtc, minutesOfDay } from "@/lib/tz";
import { addVisitToInvoice, removeVisitFromInvoice } from "@/features/billing/service";
import { bookableBundles, bundleLeft, startBundle } from "@/features/bundles/service";
import { consumePackageSession, returnPackageSession } from "@/features/packages/service";
import { syncItemsWithAppointment } from "@/features/plans/service";
import { expandSchedule, type ScheduleDay, type ScheduleEnd } from "./schedule";
import { findFreeSlots, type Hours, type Slot } from "./slots";
import { ACTIVE_STATUSES, canMove, nextStatus } from "./state";

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };

import { ForbiddenError } from "@/server/permissions/errors";

export { ForbiddenError };

type Member = { id: string; role: RoleKey };
const asMember = (a: Actor): Member => ({ id: a.memberId, role: a.role });
const base = (a: Actor) => ({ clinicId: a.clinicId, actorUserId: a.userId, actorRole: a.role });

/** Whether this actor sees all appointments or only their own; null = no access at all. */
function viewScope(a: Actor): "all" | "own" | null {
  const grant = grantOf(asMember(a), "appointments.view_book");
  if (!grant) return null;
  return grant.level === "own" ? "own" : "all";
}

function requireView(a: Actor): "all" | "own" {
  const scope = viewScope(a);
  if (!scope) throw new ForbiddenError();
  return scope;
}

/** Booking for a practitioner: `own` grants only allow booking for oneself. */
function assertCanBook(a: Actor, practitionerId: string) {
  if (
    !can(asMember(a), "appointments.view_book", {
      mode: "write",
      ownedByMember: practitionerId === a.memberId,
    })
  ) {
    throw new ForbiddenError();
  }
}

function assertCanMoveCancel(a: Actor, practitionerId: string) {
  if (
    !can(asMember(a), "appointments.move_cancel", {
      mode: "write",
      ownedByMember: practitionerId === a.memberId,
    })
  ) {
    throw new ForbiddenError();
  }
}

/** Postgres exclusion violation (the double-booking constraint), whether or not the driver wraps it. */
function isOverlapViolation(error: unknown): boolean {
  for (
    let e = error as { code?: string; cause?: unknown } | undefined, i = 0;
    e && i < 4;
    e = e.cause as typeof e, i++
  ) {
    if (e.code === "23P01") return true;
  }
  return false;
}

export type PractitionerOption = { memberId: string; name: string };
export type ServiceOption = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  durationMin: number;
  priceFils: number;
};

export async function getBookingOptions(tx: Tx, a: Actor) {
  const scope = requireView(a);
  const [serviceRows, practitionerRows] = await Promise.all([
    tx
      .select({
        id: services.id,
        nameAr: services.nameAr,
        nameEn: services.nameEn,
        durationMin: services.durationMin,
        priceFils: services.priceFils,
      })
      .from(services)
      .where(eq(services.active, true))
      .orderBy(asc(services.nameAr)),
    tx
      .select({ memberId: members.id, name: users.name })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.isPractitioner, true), eq(members.status, "active")))
      .orderBy(asc(members.createdAt)),
  ]);
  const practitioners =
    scope === "own" ? practitionerRows.filter((p) => p.memberId === a.memberId) : practitionerRows;
  return {
    services: serviceRows as ServiceOption[],
    bundles: await bookableBundles(tx),
    practitioners: practitioners as PractitionerOption[],
  };
}

/** Opening hours for the calendar and slot finder (any role that can see appointments). */
export async function getWorkingHours(tx: Tx, a: Actor): Promise<Hours> {
  requireView(a);
  return (await mainBranch(tx))?.workingHours ?? {};
}

export type AppointmentView = {
  pendingApproval: boolean;
  id: string;
  status: (typeof appointments.$inferSelect)["status"];
  startsAt: Date;
  endsAt: Date;
  practitionerId: string;
  roomId: string | null;
  seriesId: string | null;
  /** Where this visit sits in its series ("3 of 8"), counting every visit of the series that wasn't deleted. */
  seriesPosition: { n: number; total: number } | null;
  patient: {
    id: string;
    nameAr: string;
    nameEn: string | null;
    phone: string;
    fileNo: number;
    allergies: string[];
  };
  service: { id: string; nameAr: string; nameEn: string | null };
  note: string | null;
  arrivedAt: Date | null;
  /** Reception has dealt with this visit's bill. */
  checkedOutAt: Date | null;
};

/** Appointments overlapping [from, to), without cancelled ones. Doctors see only their own. */
export async function listAppointments(
  tx: Tx,
  a: Actor,
  range: { from: Date; to: Date },
): Promise<AppointmentView[]> {
  requireView(a);
  // Each branch has its own day (phase 6): the branch in use; with one branch, all of them.
  const branch = await mainBranch(tx);
  return appointmentViews(
    tx,
    a,
    and(
      lt(appointments.startsAt, range.to),
      gt(appointments.endsAt, range.from),
      branch ? eq(appointments.branchId, branch.id) : undefined,
    ),
  );
}

/** One appointment for its window, from any branch (a patient's visits are not split by branch). Null when not theirs. */
export async function getAppointment(tx: Tx, a: Actor, id: string): Promise<AppointmentView | null> {
  return (await appointmentViews(tx, a, eq(appointments.id, id)))[0] ?? null;
}

async function appointmentViews(tx: Tx, a: Actor, which: SQL | undefined): Promise<AppointmentView[]> {
  const scope = requireView(a);
  const rows = await tx
    .select({
      id: appointments.id,
      status: appointments.status,
      pendingApproval: appointments.pendingApproval,
      startsAt: appointments.startsAt,
      endsAt: appointments.endsAt,
      practitionerId: appointments.practitionerId,
      roomId: appointments.roomId,
      seriesId: appointments.seriesId,
      note: appointments.note,
      arrivedAt: appointments.arrivedAt,
      checkedOutAt: appointments.checkedOutAt,
      patientId: patients.id,
      patientNameAr: patients.nameAr,
      patientNameEn: patients.nameEn,
      patientPhone: patients.phone,
      fileNo: patients.fileNo,
      alerts: patients.alerts,
      serviceId: services.id,
      serviceNameAr: services.nameAr,
      serviceNameEn: services.nameEn,
      extraServiceIds: appointments.extraServiceIds,
      bundleName: bundles.nameAr,
    })
    .from(appointments)
    .leftJoin(bundles, eq(bundles.id, appointments.bundleId))
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .where(
      and(
        isNull(appointments.deletedAt),
        ne(appointments.status, "cancelled"),
        which,
        scope === "own" ? eq(appointments.practitionerId, a.memberId) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt));
  const named = await withExtraNames(tx);
  const seriesIds = [...new Set(rows.flatMap((r) => (r.seriesId ? [r.seriesId] : [])))];
  const position = new Map<string, { n: number; total: number }>();
  if (seriesIds.length > 0) {
    const ranked = await tx
      .select({
        id: appointments.id,
        n: sql<number>`row_number() over (partition by ${appointments.seriesId} order by ${appointments.startsAt})`,
        total: sql<number>`count(*) over (partition by ${appointments.seriesId})`,
      })
      .from(appointments)
      .where(and(inArray(appointments.seriesId, seriesIds), isNull(appointments.deletedAt)));
    for (const r of ranked) position.set(r.id, { n: Number(r.n), total: Number(r.total) });
  }
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    pendingApproval: r.pendingApproval,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    practitionerId: r.practitionerId,
    roomId: r.roomId,
    seriesId: r.seriesId,
    seriesPosition: position.get(r.id) ?? null,
    note: r.note,
    arrivedAt: r.arrivedAt,
    checkedOutAt: r.checkedOutAt,
    patient: {
      id: r.patientId,
      nameAr: r.patientNameAr,
      nameEn: r.patientNameEn,
      phone: r.patientPhone,
      fileNo: r.fileNo,
      allergies: r.alerts.allergies,
    },
    service: {
      id: r.serviceId,
      nameAr: [named(r.serviceNameAr, r.extraServiceIds), r.bundleName].filter(Boolean).join(" · "),
      nameEn: r.serviceNameEn && named(r.serviceNameEn, r.extraServiceIds, "en"),
    },
  }));
}

/** «Check-up + Cleaning»: the booked service's name followed by the other services of the same visit. */
export async function withExtraNames(tx: Tx) {
  const all = await tx.select({ id: services.id, ar: services.nameAr, en: services.nameEn }).from(services);
  const byId = new Map(all.map((s) => [s.id, s]));
  return (first: string, extra: string[], lang: "ar" | "en" = "ar") =>
    [first, ...extra.map((id) => (lang === "en" && byId.get(id)?.en) || byId.get(id)?.ar)]
      .filter(Boolean)
      .join(" + ");
}

/** The booked services, first one first, or null when any is missing or switched off. */
async function bookable(tx: Tx, serviceId: string, extra: string[] = []) {
  const ids = [...new Set([serviceId, ...extra])];
  const rows = await tx
    .select()
    .from(services)
    .where(and(inArray(services.id, ids), eq(services.active, true)));
  if (rows.length !== ids.length) return null;
  return {
    extraIds: ids.slice(1),
    durationMin: rows.reduce((s, r) => s + r.durationMin, 0),
  };
}

/** The local calendar day `YYYY-MM-DD` (Asia/Amman). */
export function listDay(tx: Tx, a: Actor, dateKey: string) {
  const { start, end } = dayBounds(dateKey);
  return listAppointments(tx, a, { from: start, to: end });
}

export type BookError =
  | "overlap"
  | "blocked"
  | "room_busy"
  | "room_not_found"
  | "patient_not_found"
  | "service_not_found"
  | "practitioner_not_found"
  | "no_branch"
  | "empty_schedule";
/** `reason` is the block's reason when `error` is "blocked". */
export type BookResult = { ok: true; id: string } | { ok: false; error: BookError; reason?: string };

/** Another live appointment in the same room at the same time (the room warning; it never blocks by itself). */
async function roomBusy(tx: Tx, roomId: string, start: Date, end: Date, exceptId?: string) {
  const rows = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.roomId, roomId),
        isNull(appointments.deletedAt),
        inArray(appointments.status, [...ACTIVE_STATUSES]),
        lt(appointments.startsAt, end),
        gt(appointments.endsAt, start),
        exceptId ? ne(appointments.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** The warnings staff may override: blocked time and a busy room. Returns the first one that applies. */
async function conflicts(
  tx: Tx,
  input: { practitionerId: string; roomId?: string | null; overrideBlock?: boolean; overrideRoom?: boolean },
  start: Date,
  end: Date,
  exceptId?: string,
): Promise<BookResult | null> {
  if (!input.overrideBlock) {
    const reason = blockedReason(
      await blockedIntervalsUnchecked(tx, start, end),
      input.practitionerId,
      start,
      end,
    );
    if (reason !== null) return { ok: false, error: "blocked", reason };
  }
  if (input.roomId && !input.overrideRoom && (await roomBusy(tx, input.roomId, start, end, exceptId)))
    return { ok: false, error: "room_busy" };
  return null;
}

async function hasOverlap(tx: Tx, practitionerId: string, start: Date, end: Date, exceptId?: string) {
  const rows = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.practitionerId, practitionerId),
        isNull(appointments.deletedAt),
        inArray(appointments.status, [...ACTIVE_STATUSES]),
        lt(appointments.startsAt, end),
        gt(appointments.endsAt, start),
        exceptId ? ne(appointments.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function createAppointment(
  tx: Tx,
  a: Actor,
  input: {
    patientId: string;
    serviceId: string;
    /** More services in the same visit: the block is as long as all of them. */
    extraServiceIds?: string[];
    /** Booked as this ready bundle; `serviceId` is the service of the bundle this visit is for. */
    bundleId?: string | null;
    practitionerId: string;
    startsAt: Date;
    note?: string | null;
    reminderOptIn?: boolean;
    roomId?: string | null;
    /** Staff were warned about blocked time / a busy room and chose to book anyway. */
    overrideBlock?: boolean;
    overrideRoom?: boolean;
  },
  extra: {
    source?: AppointmentSource;
    status?: AppointmentStatus;
    arrivedAt?: Date;
    seriesId?: string;
  } = {},
): Promise<BookResult> {
  assertCanBook(a, input.practitionerId);
  const [[patient], [service], [practitioner], branch] = await Promise.all([
    tx
      .select({ id: patients.id })
      .from(patients)
      .where(and(eq(patients.id, input.patientId), isNull(patients.deletedAt))),
    bookable(tx, input.serviceId, input.extraServiceIds).then((s) => [s]),
    tx
      .select({ id: members.id })
      .from(members)
      .where(
        and(
          eq(members.id, input.practitionerId),
          eq(members.isPractitioner, true),
          eq(members.status, "active"),
        ),
      ),
    mainBranch(tx),
  ]);
  if (!patient) return { ok: false, error: "patient_not_found" };
  if (!service) return { ok: false, error: "service_not_found" };
  if (!practitioner) return { ok: false, error: "practitioner_not_found" };
  if (!branch) return { ok: false, error: "no_branch" };
  // A patient already on this bundle just uses a session: the visit carries the bundle only when it has to start one.
  let bundleId: string | null = null;
  if (input.bundleId) {
    const bundle = (await bookableBundles(tx)).find((b) => b.id === input.bundleId);
    if (
      !bundle ||
      input.extraServiceIds?.length ||
      !bundle.lines.some((l) => l.serviceId === input.serviceId)
    )
      return { ok: false, error: "service_not_found" };
    if ((await bundleLeft(tx, input.patientId, bundle.id)).length === 0) bundleId = bundle.id;
  }
  if (input.roomId) {
    const [room] = await tx
      .select({ id: rooms.id })
      .from(rooms)
      .where(and(eq(rooms.id, input.roomId), eq(rooms.active, true)));
    if (!room) return { ok: false, error: "room_not_found" };
  }

  const endsAt = new Date(input.startsAt.getTime() + service.durationMin * 60_000);
  if (await hasOverlap(tx, input.practitionerId, input.startsAt, endsAt))
    return { ok: false, error: "overlap" };
  const conflict = await conflicts(tx, input, input.startsAt, endsAt);
  if (conflict) return conflict;
  try {
    // A savepoint, so a constraint violation (a race with another booking) doesn't abort the caller's transaction.
    const id = await tx.transaction(async (sp) => {
      const [row] = await sp
        .insert(appointments)
        .values({
          clinicId: a.clinicId,
          branchId: branch.id,
          patientId: input.patientId,
          practitionerId: input.practitionerId,
          serviceId: input.serviceId,
          extraServiceIds: service.extraIds,
          bundleId,
          startsAt: input.startsAt,
          endsAt,
          note: input.note ?? null,
          reminderOptIn: input.reminderOptIn ?? true,
          roomId: input.roomId ?? null,
          seriesId: extra.seriesId ?? null,
          source: extra.source ?? "staff",
          status: extra.status ?? "booked",
          arrivedAt: extra.arrivedAt ?? null,
          createdBy: a.memberId,
        })
        .returning({ id: appointments.id });
      return row.id;
    });
    await audit(tx, {
      ...base(a),
      action: "appointment.create",
      entity: "appointment",
      entityId: id,
      patientId: input.patientId,
    });
    return { ok: true, id };
  } catch (error) {
    if (isOverlapViolation(error)) return { ok: false, error: "overlap" };
    throw error;
  }
}

async function load(tx: Tx, id: string) {
  const [row] = await tx
    .select()
    .from(appointments)
    .where(and(eq(appointments.id, id), isNull(appointments.deletedAt)));
  return row ?? null;
}

export type ChangeResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "not_found"
        | "overlap"
        | "invalid_state"
        | "practitioner_not_found"
        | "too_early"
        | "blocked"
        | "room_busy"
        | "room_not_found";
      reason?: string;
    };

export async function moveAppointment(
  tx: Tx,
  a: Actor,
  id: string,
  to: {
    startsAt: Date;
    practitionerId?: string;
    /** undefined keeps the room, null clears it. */
    roomId?: string | null;
    overrideBlock?: boolean;
    overrideRoom?: boolean;
  },
): Promise<ChangeResult> {
  const appt = await load(tx, id);
  if (!appt) return { ok: false, error: "not_found" };
  const practitionerId = to.practitionerId ?? appt.practitionerId;
  // `own` grants: the appointment and its new practitioner must both be the actor's.
  assertCanMoveCancel(a, appt.practitionerId);
  assertCanMoveCancel(a, practitionerId);
  if (!canMove(appt.status)) return { ok: false, error: "invalid_state" };
  if (practitionerId !== appt.practitionerId) {
    const [p] = await tx
      .select({ id: members.id })
      .from(members)
      .where(
        and(eq(members.id, practitionerId), eq(members.isPractitioner, true), eq(members.status, "active")),
      );
    if (!p) return { ok: false, error: "practitioner_not_found" };
  }
  const endsAt = new Date(to.startsAt.getTime() + (appt.endsAt.getTime() - appt.startsAt.getTime()));
  if (await hasOverlap(tx, practitionerId, to.startsAt, endsAt, id)) return { ok: false, error: "overlap" };
  const roomId = to.roomId === undefined ? appt.roomId : to.roomId;
  if (to.roomId) {
    const [room] = await tx
      .select({ id: rooms.id })
      .from(rooms)
      .where(and(eq(rooms.id, to.roomId), eq(rooms.active, true)));
    if (!room) return { ok: false, error: "room_not_found" };
  }
  const conflict = await conflicts(
    tx,
    { practitionerId, roomId, overrideBlock: to.overrideBlock, overrideRoom: to.overrideRoom },
    to.startsAt,
    endsAt,
    id,
  );
  if (conflict && !conflict.ok)
    return { ok: false, error: conflict.error as "blocked" | "room_busy", reason: conflict.reason };
  try {
    await tx.transaction((sp) =>
      sp
        .update(appointments)
        // A moved appointment needs the patient to reconfirm the new time, and any reminder already sent is stale.
        .set({ startsAt: to.startsAt, endsAt, practitionerId, roomId, status: "booked", confirmedAt: null })
        .where(eq(appointments.id, id)),
    );
  } catch (error) {
    if (isOverlapViolation(error)) return { ok: false, error: "overlap" };
    throw error;
  }
  await tx
    .update(messages)
    .set({ status: "pending_manual", sentAt: null, sentBy: null })
    .where(and(eq(messages.appointmentId, id), eq(messages.status, "sent_manual")));
  await audit(tx, {
    ...base(a),
    action: "appointment.move",
    entity: "appointment",
    entityId: id,
    patientId: appt.patientId,
  });
  return { ok: true };
}

async function transition(
  tx: Tx,
  a: Actor,
  id: string,
  action: "cancel" | "no_show" | "leave",
  now: Date,
): Promise<ChangeResult> {
  const appt = await load(tx, id);
  if (!appt) return { ok: false, error: "not_found" };
  assertCanMoveCancel(a, appt.practitionerId);
  if (appt.pendingApproval) return { ok: false, error: "invalid_state" };
  const next = nextStatus(appt.status, action);
  if (!next) return { ok: false, error: "invalid_state" };
  if (action === "no_show" && now < appt.startsAt) return { ok: false, error: "too_early" };
  await tx.update(appointments).set({ status: next }).where(eq(appointments.id, id));
  // A cancelled visit frees its treatment-plan item to be booked again.
  if (next === "cancelled") await syncItemsWithAppointment(tx, a, id, "planned", now);
  await audit(tx, {
    ...base(a),
    action: `appointment.${action}`,
    entity: "appointment",
    entityId: id,
    patientId: appt.patientId,
  });
  return { ok: true };
}

export const cancelAppointment = (tx: Tx, a: Actor, id: string, now = new Date()) =>
  transition(tx, a, id, "cancel", now);
export const markNoShow = (tx: Tx, a: Actor, id: string, now = new Date()) =>
  transition(tx, a, id, "no_show", now);

/** The patient checked in, then left without being seen: the visit is cancelled and nothing is billed. */
export const leaveWithoutVisit = (tx: Tx, a: Actor, id: string, now = new Date()) =>
  transition(tx, a, id, "leave", now);

export type PatientHit = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  phone: string;
  fileNo: number;
  allergies: string[];
};

/** Patient search for the booking dialog and the quick search: any role that can book, up to 8 results. */
export async function searchPatientsForBooking(tx: Tx, a: Actor, q: string): Promise<PatientHit[]> {
  requireView(a);
  const query = q.trim();
  if (!canSearch(query)) return [];
  const rows = await tx
    .select({
      id: patients.id,
      nameAr: patients.nameAr,
      nameEn: patients.nameEn,
      phone: patients.phone,
      fileNo: patients.fileNo,
      alerts: patients.alerts,
    })
    .from(patients)
    .where(and(isNull(patients.deletedAt), patientSearchCondition(query)))
    .orderBy(...patientSearchOrder(query), asc(patients.nameAr))
    .limit(8);
  return rows.map(({ alerts, ...r }) => ({ ...r, allergies: alerts.allergies }));
}

/** The next free slots for a service, across practitioners (or one). */
export async function findSlots(
  tx: Tx,
  a: Actor,
  input: {
    serviceId: string;
    extraServiceIds?: string[];
    practitionerId?: string;
    from?: Date;
    count?: number;
  },
): Promise<Slot[]> {
  const scope = requireView(a);
  const service = await bookable(tx, input.serviceId, input.extraServiceIds);
  if (!service) return [];
  const { practitioners } = await getBookingOptions(tx, a);
  let ids = practitioners.map((p) => p.memberId);
  if (input.practitionerId) ids = ids.filter((id) => id === input.practitionerId);
  if (scope === "own") ids = ids.filter((id) => id === a.memberId);
  if (ids.length === 0) return [];

  const from = input.from ?? new Date();
  const horizon = new Date(from.getTime() + 31 * 24 * 60 * 60_000);
  const busyRows = await tx
    .select({
      practitionerId: appointments.practitionerId,
      start: appointments.startsAt,
      end: appointments.endsAt,
    })
    .from(appointments)
    .where(
      and(
        inArray(appointments.practitionerId, ids),
        isNull(appointments.deletedAt),
        inArray(appointments.status, [...ACTIVE_STATUSES]),
        gte(appointments.endsAt, from),
        lt(appointments.startsAt, horizon),
      ),
    );
  // Blocked time is busy time, for the whole clinic or one practitioner.
  const blocked = (await blockedIntervalsUnchecked(tx, from, horizon)).flatMap((b) =>
    (b.practitionerId ? [b.practitionerId] : ids)
      .filter((id) => ids.includes(id))
      .map((practitionerId) => ({ practitionerId, start: b.start, end: b.end })),
  );
  return findFreeSlots({
    from,
    practitionerIds: ids,
    hours: await getWorkingHours(tx, a),
    practitionerHours: await memberHoursMap(tx, ids),
    busy: [...busyRows, ...blocked],
    durationMin: service.durationMin,
    count: input.count ?? 3,
  });
}

export type FlowAction = "arrive" | "call_in" | "end_session";

const FLOW_STAMP = { arrive: "arrivedAt", call_in: "startedAt", end_session: "endedAt" } as const;

/**
 * Reception flow (Today screen): arrived → called in → session ended. Needs `appointments.view_book`
 * for write (doctors: only their own appointments). Stamps arrived_at / started_at / ended_at.
 */
export async function flowAppointment(
  tx: Tx,
  a: Actor,
  id: string,
  action: FlowAction,
  now = new Date(),
): Promise<ChangeResult> {
  const appt = await load(tx, id);
  if (!appt) return { ok: false, error: "not_found" };
  assertCanBook(a, appt.practitionerId);
  if (appt.pendingApproval) return { ok: false, error: "invalid_state" };
  const next = nextStatus(appt.status, action);
  if (!next) return { ok: false, error: "invalid_state" };
  await tx
    .update(appointments)
    .set({ status: next, [FLOW_STAMP[action]]: now })
    .where(eq(appointments.id, id));
  await audit(tx, {
    ...base(a),
    action: `appointment.${action}`,
    entity: "appointment",
    entityId: id,
    patientId: appt.patientId,
  });
  if (action === "end_session") {
    // Completing a visit uses a session from the patient's package for this service, or else bills it:
    // creates or extends the patient's open invoice.
    if (appt.bundleId) await startBundle(tx, a, appt.patientId, appt.bundleId, now);
    for (const serviceId of [appt.serviceId, ...appt.extraServiceIds]) {
      const visit = { appointmentId: id, patientId: appt.patientId, serviceId };
      if (!(await consumePackageSession(tx, a, visit, now))) await addVisitToInvoice(tx, a, visit);
    }
    // A treatment-plan item booked for this visit is now done.
    await syncItemsWithAppointment(tx, a, id, "done", now);
  }
  return { ok: true };
}

export type UndoResult =
  | { ok: true }
  | { ok: false; error: "not_found" | "invalid_state" | "undo_too_late" | "undo_billed" | "overlap" };

/**
 * Takes the last flow step back after a mistake: arrived, called in, session ended or no-show. Same day only, and by
 * whoever may run the flow. `from` is the status the person was looking at, so a late click can't undo a step someone
 * else has just made. Un-ending a session also takes back what ending it did: the invoice line, the package session
 * and the treatment-plan items.
 */
export async function undoFlow(
  tx: Tx,
  a: Actor,
  id: string,
  from: AppointmentStatus,
  now = new Date(),
): Promise<UndoResult> {
  const [appt] = await tx
    .select()
    .from(appointments)
    .where(and(eq(appointments.id, id), isNull(appointments.deletedAt)))
    .for("update");
  if (!appt) return { ok: false, error: "not_found" };
  assertCanBook(a, appt.practitionerId);
  const next = nextStatus(appt.status, "undo");
  if (!next || appt.status !== from) return { ok: false, error: "invalid_state" };
  const stepAt =
    from === "arrived"
      ? appt.arrivedAt
      : from === "in_session"
        ? appt.startedAt
        : from === "completed"
          ? appt.endedAt
          : appt.startsAt;
  if (!stepAt || dateKeyOf(stepAt) !== dateKeyOf(now)) return { ok: false, error: "undo_too_late" };

  if (from === "completed") {
    const visit = { appointmentId: id, patientId: appt.patientId };
    if (appt.checkedOutAt || !(await removeVisitFromInvoice(tx, a, visit, now)))
      return { ok: false, error: "undo_billed" };
    await returnPackageSession(tx, a, visit, now);
    await syncItemsWithAppointment(tx, a, id, "booked", stepAt);
  }
  try {
    // Its own savepoint: a no-show's slot may have been given to someone else since.
    await tx.transaction((sp) =>
      sp
        .update(appointments)
        .set({
          status: next === "booked" && appt.confirmedAt ? "confirmed" : next,
          ...(from === "arrived" && { arrivedAt: null }),
          ...(from === "in_session" && { startedAt: null }),
          ...(from === "completed" && { endedAt: null }),
        })
        .where(eq(appointments.id, id)),
    );
  } catch (error) {
    if (isOverlapViolation(error)) return { ok: false, error: "overlap" };
    throw error;
  }
  await audit(tx, {
    ...base(a),
    action: "appointment.undo",
    entity: "appointment",
    entityId: id,
    patientId: appt.patientId,
    reason: `from ${from}`,
  });
  return { ok: true };
}

/** The first free slot for the shortest active service, for the Today summary. */
export async function firstFreeSlot(tx: Tx, a: Actor, from = new Date()): Promise<Slot | null> {
  requireView(a);
  const [shortest] = await tx
    .select({ id: services.id })
    .from(services)
    .where(eq(services.active, true))
    .orderBy(asc(services.durationMin))
    .limit(1);
  if (!shortest) return null;
  return (await findSlots(tx, a, { serviceId: shortest.id, from, count: 1 }))[0] ?? null;
}

/** Staff confirm an appointment by hand (the patient replied or phoned): booked → confirmed. */
export async function confirmAppointment(
  tx: Tx,
  a: Actor,
  id: string,
  now = new Date(),
): Promise<ChangeResult> {
  const appt = await load(tx, id);
  if (!appt) return { ok: false, error: "not_found" };
  assertCanBook(a, appt.practitionerId);
  if (appt.pendingApproval) return { ok: false, error: "invalid_state" };
  const next = nextStatus(appt.status, "confirm");
  if (!next) return { ok: false, error: "invalid_state" };
  await tx.update(appointments).set({ status: next, confirmedAt: now }).where(eq(appointments.id, id));
  await audit(tx, {
    ...base(a),
    action: "appointment.confirm",
    entity: "appointment",
    entityId: id,
    patientId: appt.patientId,
  });
  return { ok: true };
}

export type PatientAppointment = {
  id: string;
  startsAt: Date;
  status: (typeof appointments.$inferSelect)["status"];
  serviceName: string;
  doctorName: string;
  practitionerId: string;
  pendingApproval: boolean;
};

/** A patient's appointments, newest first, for the side panel. Doctors (own scope) only see their own. */
export async function listPatientAppointments(
  tx: Tx,
  a: Actor,
  patientId: string,
  limit = 8,
): Promise<PatientAppointment[]> {
  const scope = requireView(a);
  const rows = await tx
    .select({
      id: appointments.id,
      startsAt: appointments.startsAt,
      status: appointments.status,
      serviceName: services.nameAr,
      extraServiceIds: appointments.extraServiceIds,
      doctorName: users.name,
      practitionerId: appointments.practitionerId,
      pendingApproval: appointments.pendingApproval,
    })
    .from(appointments)
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .innerJoin(members, eq(members.id, appointments.practitionerId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(appointments.patientId, patientId),
        isNull(appointments.deletedAt),
        ne(appointments.status, "cancelled"),
        scope === "own" ? eq(appointments.practitionerId, a.memberId) : undefined,
      ),
    )
    .orderBy(desc(appointments.startsAt))
    .limit(limit);
  const named = await withExtraNames(tx);
  return rows.map(({ extraServiceIds, ...r }) => ({
    ...r,
    serviceName: named(r.serviceName, extraServiceIds),
  }));
}

export type SeriesResult =
  | {
      ok: true;
      placed: { startsAt: Date; id: string }[];
      failed: { startsAt: Date; error: BookError; reason?: string }[];
    }
  | { ok: false; error: BookError; reason?: string };

/**
 * A visit schedule (Sun, Tue and Thu for a month…): every visit of the schedule is checked for overlaps, blocked time
 * and the room; the ones that can't be placed are reported, never forced. `skip` holds the days staff unticked in the
 * preview. The first visit may use the overrides (staff saw its warning); the rest never do. All visits share one
 * series, so the rest can be cancelled together.
 */
export type ScheduleInput = Parameters<typeof createAppointment>[2] & {
  days: ScheduleDay[];
  end: ScheduleEnd;
  skip?: string[];
};

function occurrencesOf(input: Pick<ScheduleInput, "startsAt" | "days" | "end" | "skip">): Date[] {
  const first = { date: dateKeyOf(input.startsAt), minutes: minutesOfDay(input.startsAt) };
  const skip = new Set(input.skip ?? []);
  return expandSchedule(first, input.days, input.end)
    .filter((o) => !skip.has(o.date))
    .map((o) => localToUtc(o.date, o.minutes));
}

export async function createSchedule(tx: Tx, a: Actor, input: ScheduleInput): Promise<SeriesResult> {
  const { days: _days, end: _end, skip: _skip, ...one } = input;
  void _days;
  void _end;
  void _skip;
  const starts = occurrencesOf(input);
  if (starts.length === 0) return { ok: false, error: "empty_schedule" };
  const seriesId = uuidv7();
  const placed: { startsAt: Date; id: string }[] = [];
  const failed: { startsAt: Date; error: BookError; reason?: string }[] = [];
  for (const startsAt of starts) {
    const first = startsAt.getTime() === input.startsAt.getTime();
    const res = await createAppointment(
      tx,
      a,
      first
        ? { ...one, startsAt }
        : // Later visits of a series use the bundle's sessions; they never start another one.
          { ...one, startsAt, bundleId: null, overrideBlock: false, overrideRoom: false },
      { seriesId },
    );
    if (res.ok) placed.push({ startsAt, id: res.id });
    else if (!["overlap", "blocked", "room_busy"].includes(res.error)) return res;
    else failed.push({ startsAt, error: res.error, reason: res.reason });
  }
  // Nothing could be placed: that is a plain failure, not a series.
  if (placed.length === 0) return { ok: false, error: failed[0].error, reason: failed[0].reason };
  return { ok: true, placed, failed };
}

export type SchedulePreview =
  | {
      ok: true;
      visits: { startsAt: Date; problem: "overlap" | "blocked" | "room_busy" | null; reason?: string }[];
    }
  | { ok: false; error: BookError };

/** What `createSchedule` would book, with each visit's clash, before anything is saved. Reads only. */
export async function previewSchedule(
  tx: Tx,
  a: Actor,
  input: Omit<ScheduleInput, "skip" | "patientId">,
): Promise<SchedulePreview> {
  assertCanBook(a, input.practitionerId);
  const service = await bookable(tx, input.serviceId, input.extraServiceIds);
  if (!service) return { ok: false, error: "service_not_found" };
  const visits = [];
  for (const startsAt of occurrencesOf(input)) {
    const end = new Date(startsAt.getTime() + service.durationMin * 60_000);
    if (await hasOverlap(tx, input.practitionerId, startsAt, end)) {
      visits.push({ startsAt, problem: "overlap" as const });
      continue;
    }
    const first = startsAt.getTime() === input.startsAt.getTime();
    const clash = await conflicts(
      tx,
      first ? input : { ...input, overrideBlock: false, overrideRoom: false },
      startsAt,
      end,
    );
    if (clash && !clash.ok && (clash.error === "blocked" || clash.error === "room_busy"))
      visits.push({ startsAt, problem: clash.error, reason: clash.reason });
    else visits.push({ startsAt, problem: null });
  }
  return { ok: true, visits };
}

export type WalkInResult =
  { ok: true; id: string; practitionerId: string } | { ok: false; error: BookError | "no_free_practitioner" };

/**
 * A visitor without an appointment: an appointment starting now, already arrived, with the first practitioner who
 * is free for the service's length (or the one chosen). Doctors (own scope) can only register themselves.
 */
export async function createWalkIn(
  tx: Tx,
  a: Actor,
  input: {
    patientId: string;
    serviceId: string;
    extraServiceIds?: string[];
    practitionerId?: string;
    roomId?: string | null;
  },
  now = new Date(),
): Promise<WalkInResult> {
  const scope = requireView(a);
  const service = await bookable(tx, input.serviceId, input.extraServiceIds);
  if (!service) return { ok: false, error: "service_not_found" };
  const { practitioners } = await getBookingOptions(tx, a);
  let ids = practitioners.map((p) => p.memberId);
  if (input.practitionerId) ids = ids.filter((id) => id === input.practitionerId);
  if (scope === "own") ids = ids.filter((id) => id === a.memberId);
  const start = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const end = new Date(start.getTime() + service.durationMin * 60_000);
  const blocks = await blockedIntervalsUnchecked(tx, start, end);
  for (const id of ids) {
    if (blockedReason(blocks, id, start, end) !== null) continue;
    if (await hasOverlap(tx, id, start, end)) continue;
    const res = await createAppointment(
      tx,
      a,
      {
        patientId: input.patientId,
        serviceId: input.serviceId,
        extraServiceIds: input.extraServiceIds,
        practitionerId: id,
        startsAt: start,
        roomId: input.roomId,
        reminderOptIn: false,
      },
      { source: "walk_in", status: "arrived", arrivedAt: now },
    );
    if (res.ok) return { ok: true, id: res.id, practitionerId: id };
    if (res.error !== "overlap" && res.error !== "blocked") return res;
  }
  return { ok: false, error: "no_free_practitioner" };
}

export type CancelSeriesResult =
  { ok: true; cancelled: number } | { ok: false; error: "not_found" | "not_series" };

/**
 * Cancels this visit and every later visit of its series that is still booked or confirmed (a visit that
 * already happened or was started is left alone). Each one needs the same right as cancelling it by hand.
 */
export async function cancelSeriesFrom(
  tx: Tx,
  a: Actor,
  id: string,
  now = new Date(),
): Promise<CancelSeriesResult> {
  const appt = await load(tx, id);
  if (!appt) return { ok: false, error: "not_found" };
  if (!appt.seriesId) return { ok: false, error: "not_series" };
  const rows = await tx
    .select()
    .from(appointments)
    .where(
      and(
        eq(appointments.seriesId, appt.seriesId),
        gte(appointments.startsAt, appt.startsAt),
        isNull(appointments.deletedAt),
        inArray(appointments.status, ["booked", "confirmed"]),
      ),
    );
  let cancelled = 0;
  for (const row of rows) {
    assertCanMoveCancel(a, row.practitionerId);
    const res = await transition(tx, a, row.id, "cancel", now);
    if (res.ok) cancelled++;
  }
  return { ok: true, cancelled };
}

export type PackageHint = { nth: number; total: number; left: number } | null;

/**
 * "Session 3 of 8": when the patient has a usable package for this service, which session a new booking would be
 * (sessions used + visits already booked and not yet done + 1). Null when there is no package or every session is used or booked.
 */
export async function packageHint(
  tx: Tx,
  a: Actor,
  patientId: string,
  serviceId: string,
  now = new Date(),
): Promise<PackageHint> {
  requireView(a);
  const today = dateKeyOf(now);
  const [pkg] = await tx
    .select()
    .from(packages)
    .where(
      and(
        eq(packages.patientId, patientId),
        eq(packages.serviceId, serviceId),
        isNull(packages.cancelledAt),
        lt(packages.sessionsUsed, packages.sessionsTotal),
        or(isNull(packages.expiresOn), gte(packages.expiresOn, today)),
      ),
    )
    .orderBy(asc(packages.createdAt))
    .limit(1);
  if (!pkg) return null;
  const rows = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.patientId, patientId),
        eq(appointments.serviceId, serviceId),
        isNull(appointments.deletedAt),
        inArray(appointments.status, ["booked", "confirmed", "arrived", "in_session"]),
      ),
    );
  const nth = pkg.sessionsUsed + rows.length + 1;
  if (nth > pkg.sessionsTotal) return null; // every session is already used or booked
  return { nth, total: pkg.sessionsTotal, left: pkg.sessionsTotal - nth + 1 };
}
