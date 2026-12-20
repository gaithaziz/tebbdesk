import { createHash, randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { blockedIntervalsUnchecked, memberHoursMap } from "@/features/calendar/service";
import { withExtraNames } from "@/features/appointments/service";
import { bookableBundles, bundleLeft } from "@/features/bundles/service";
import { findFreeSlots, type Busy, type Hours } from "@/features/appointments/slots";
import { ACTIVE_STATUSES } from "@/features/appointments/state";
import { normalizePhone, phoneSearchKey } from "@/lib/format";
import { dateKeyOf, dayBounds, isDateKey } from "@/lib/tz";
import { audit } from "@/server/audit";
import { db, runAsTenant, type Db, type Tx } from "@/server/db";
import {
  appointments,
  auditLog,
  branches,
  bundles,
  clinics,
  members,
  patients,
  services,
  users,
  type ClinicStatus,
} from "@/server/db/schema";
import { can, grantOf } from "@/server/permissions/can";
import { ForbiddenError } from "@/server/permissions/errors";
import type { RoleKey } from "@/server/permissions/matrix";
import { bookingSettings, bookingSettingsSchema, type BookingSettings } from "./settings";

const MIN = 60_000;
/** Lifecycle states that still take new bookings (docs/DOMAIN.md › Clinic lifecycle). */
const OPEN_STATUSES: ClinicStatus[] = ["trial", "active", "past_due"];

// ───────────────────────── the public clinic ─────────────────────────

export type PublicClinic = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  brandColor: string;
  logoKey: string | null;
  settings: BookingSettings;
  address: string | null;
  mapUrl: string | null;
  phone: string | null;
  hours: Hours;
  /** The branch this booking is for (phase 6), and every live branch when the patient has to choose. */
  branchId: string;
  branches: { id: string; name: string; address: string | null }[];
};

/** The clinic behind a booking page, or null if it doesn't exist or can't take bookings (closed, switched off). */
export async function loadPublicClinic(
  slug: string,
  conn: Db = db(),
  wantedBranchId: string | null = null,
): Promise<PublicClinic | null> {
  const [clinic] = await conn.select().from(clinics).where(eq(clinics.slug, slug)).limit(1);
  if (!clinic || !OPEN_STATUSES.includes(clinic.status)) return null;
  const settings = bookingSettings(clinic.settings);
  if (!settings.enabled) return null;
  // Branch rows are tenant data: read them inside the clinic's own scope.
  const live = await runAsTenant(conn, clinic.id, (tx) =>
    tx
      .select()
      .from(branches)
      .where(and(eq(branches.clinicId, clinic.id), isNull(branches.deletedAt)))
      .orderBy(asc(branches.createdAt)),
  );
  // The branch the patient chose (only a live branch of this clinic), otherwise the first one.
  const branch = live.find((b) => b.id === wantedBranchId) ?? live[0];
  if (!branch) return null;
  return {
    id: clinic.id,
    slug: clinic.slug,
    nameAr: clinic.nameAr,
    nameEn: clinic.nameEn,
    brandColor: clinic.brandColor,
    logoKey: clinic.logoKey,
    settings,
    address: branch?.address ?? null,
    mapUrl: branch?.mapUrl ?? null,
    phone: branch?.phone ?? null,
    hours: branch?.workingHours ?? {},
    branchId: branch.id,
    branches: live.map((b) => ({ id: b.id, name: b.name, address: b.address })),
  };
}

export type PublicOptions = {
  services: {
    id: string;
    nameAr: string;
    nameEn: string | null;
    durationMin: number;
    priceFils: number | null;
  }[];
  practitioners: { id: string; name: string }[];
  /** Ready bundles offered online. The visit booked is for `serviceId`, the first service in the bundle. */
  bundles: {
    id: string;
    nameAr: string;
    nameEn: string | null;
    priceFils: number | null;
    serviceId: string;
    durationMin: number;
    sessions: number;
  }[];
};

async function bookablePractitioners(tx: Tx, settings: BookingSettings) {
  const rows = await tx
    .select({ id: members.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.isPractitioner, true), eq(members.status, "active")))
    .orderBy(asc(members.createdAt));
  return settings.practitionerIds ? rows.filter((r) => settings.practitionerIds!.includes(r.id)) : rows;
}

/**
 * What a patient can choose: active services marked bookable online, and the practitioners open to online booking.
 * Prices are null when this clinic hides them (`settings.booking.showPrices`), so they never reach the browser.
 */
export async function publicOptions(tx: Tx, clinic: PublicClinic): Promise<PublicOptions> {
  const svc = await tx
    .select({
      id: services.id,
      nameAr: services.nameAr,
      nameEn: services.nameEn,
      durationMin: services.durationMin,
      priceFils: services.priceFils,
    })
    .from(services)
    .where(and(eq(services.active, true), eq(services.isBookableOnline, true)))
    .orderBy(asc(services.nameAr));
  const shown = clinic.settings.showPrices ? svc : svc.map((x) => ({ ...x, priceFils: null }));
  const bundles = (await bookableBundles(tx))
    .filter((b) => b.isBookableOnline)
    .map((b) => ({
      id: b.id,
      nameAr: b.nameAr,
      nameEn: b.nameEn,
      priceFils: clinic.settings.showPrices ? b.priceFils : null,
      serviceId: b.lines[0].serviceId,
      durationMin: b.lines[0].durationMin,
      sessions: b.lines.reduce((n, l) => n + l.sessions, 0),
    }));
  return { services: shown, practitioners: await bookablePractitioners(tx, clinic.settings), bundles };
}

// ───────────────────────── slots ─────────────────────────

type SlotQuery = {
  serviceId: string;
  /** More services in the same visit: the slot is as long as all of them. */
  extraServiceIds?: string[];
  /** Booking a bundle: its service can be booked even when it isn't offered online by itself. */
  bundleId?: string | null;
  practitionerId?: string | null;
  exceptAppointmentId?: string;
};

/** The online bundle that holds this service, or null. */
async function onlineBundle(tx: Tx, bundleId: string, serviceId: string) {
  const b = (await bookableBundles(tx)).find((x) => x.id === bundleId && x.isBookableOnline);
  return b?.lines.some((l) => l.serviceId === serviceId) ? b : null;
}

/** The services after the first one, without repeats. */
const extrasOf = (serviceId: string, extra: string[] = []) =>
  [...new Set(extra)].filter((id) => id !== serviceId);

/** Free starts (one practitioner each) between the notice limit and the horizon, optionally inside one local day. */
async function freeSlots(
  tx: Tx,
  clinic: PublicClinic,
  q: SlotQuery,
  now: Date,
  opts: { day?: string; ignoreBusy?: boolean } = {},
): Promise<{ start: Date; end: Date; practitionerId: string }[]> {
  const wanted = [q.serviceId, ...extrasOf(q.serviceId, q.extraServiceIds)];
  const viaBundle = q.bundleId ? await onlineBundle(tx, q.bundleId, q.serviceId) : null;
  if (q.bundleId && (!viaBundle || wanted.length > 1)) return [];
  const chosen = await tx
    .select()
    .from(services)
    .where(
      and(
        inArray(services.id, wanted),
        eq(services.active, true),
        viaBundle ? undefined : eq(services.isBookableOnline, true),
      ),
    );
  if (chosen.length !== wanted.length) return [];
  let ids = (await bookablePractitioners(tx, clinic.settings)).map((p) => p.id);
  if (q.practitionerId) ids = ids.filter((id) => id === q.practitionerId);
  if (ids.length === 0) return [];

  const earliest = new Date(now.getTime() + clinic.settings.minNoticeMin * MIN);
  const last = new Date(now.getTime() + clinic.settings.horizonDays * 86_400_000);
  let from = earliest;
  let to = last;
  if (opts.day) {
    const b = dayBounds(opts.day);
    from = new Date(Math.max(earliest.getTime(), b.start.getTime()));
    to = new Date(Math.min(last.getTime(), b.end.getTime()));
    if (from >= to) return [];
  }
  let busy: Busy[] = [];
  if (!opts.ignoreBusy) {
    const rows = await tx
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
          lt(appointments.startsAt, to),
          q.exceptAppointmentId ? ne(appointments.id, q.exceptAppointmentId) : undefined,
        ),
      );
    busy = rows;
  }
  // Blocked time is busy time, for the whole clinic or one practitioner.
  const blocked = (await blockedIntervalsUnchecked(tx, from, to)).flatMap((b) =>
    (b.practitionerId ? [b.practitionerId] : ids)
      .filter((id) => ids.includes(id))
      .map((practitionerId) => ({ practitionerId, start: b.start, end: b.end })),
  );
  const slots = findFreeSlots({
    from,
    practitionerIds: ids,
    hours: clinic.hours,
    practitionerHours: await memberHoursMap(tx, ids),
    busy: [...busy, ...blocked],
    durationMin: chosen.reduce((sum, s) => sum + s.durationMin, 0),
    bufferMin: clinic.settings.bufferMin,
    count: 5000,
    horizonDays: opts.day ? 0 : clinic.settings.horizonDays,
    distinctStarts: true,
  });
  return slots.filter((s) => s.start < to);
}

/** The days (local `YYYY-MM-DD`) in the horizon that have at least one free slot. */
export async function availableDays(
  tx: Tx,
  clinic: PublicClinic,
  q: SlotQuery,
  now = new Date(),
): Promise<string[]> {
  const slots = await freeSlots(tx, clinic, q, now);
  return [...new Set(slots.map((s) => dateKeyOf(s.start)))].sort();
}

/** One day's grid: the free starts, and the starts that exist but are already taken (shown struck through). */
export async function daySlots(
  tx: Tx,
  clinic: PublicClinic,
  q: SlotQuery,
  day: string,
  now = new Date(),
): Promise<{ free: string[]; taken: string[] }> {
  if (!isDateKey(day)) return { free: [], taken: [] };
  const free = await freeSlots(tx, clinic, q, now, { day });
  const all = await freeSlots(tx, clinic, q, now, { day, ignoreBusy: true });
  const freeSet = new Set(free.map((s) => s.start.getTime()));
  return {
    free: free.map((s) => s.start.toISOString()),
    taken: all.filter((s) => !freeSet.has(s.start.getTime())).map((s) => s.start.toISOString()),
  };
}

// ───────────────────────── booking ─────────────────────────

export type OnlineBookingInput = {
  serviceId: string;
  extraServiceIds?: string[];
  bundleId?: string | null;
  /** Null or missing = any practitioner. */
  practitionerId?: string | null;
  startsAt: Date;
  name: string;
  phone: string;
  /** The patient agreed to the data-processing notice. */
  consent: boolean;
  whatsappOptIn: boolean;
};

export type OnlineBookingError =
  "invalid_name" | "invalid_phone" | "consent_required" | "slot_taken" | "too_many_bookings";

export type OnlineBookingResult =
  | { ok: true; token: string; appointmentId: string; pending: boolean; startsAt: Date }
  | { ok: false; error: OnlineBookingError };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const newToken = () => randomBytes(24).toString("base64url");

/** Public actions have no signed-in user; their audit rows say so. Ids only, never contact details. */
async function auditPublic(tx: Tx, clinicId: string, action: string, entityId: string, patientId?: string) {
  await tx.insert(auditLog).values({
    clinicId,
    actorUserId: null,
    actorRole: "public",
    action,
    entity: "appointment",
    entityId,
    patientId,
  });
}

/** Postgres exclusion violation (two bookings for one practitioner at once), however the driver wraps it. */
function isOverlap(error: unknown): boolean {
  for (
    let e = error as { code?: string; cause?: unknown } | undefined, i = 0;
    e && i < 4;
    e = e.cause as typeof e, i++
  )
    if (e.code === "23P01") return true;
  return false;
}

/** Slots are re-checked at booking time against the same rules the page showed. */
async function chooseSlot(
  tx: Tx,
  clinic: PublicClinic,
  q: SlotQuery,
  startsAt: Date,
  now: Date,
): Promise<{ practitionerId: string; endsAt: Date } | null> {
  const day = dateKeyOf(startsAt);
  const free = await freeSlots(tx, clinic, q, now, { day });
  const hit = free.find((s) => s.start.getTime() === startsAt.getTime());
  return hit ? { practitionerId: hit.practitionerId, endsAt: hit.end } : null;
}

/**
 * A patient books from the public page. The phone decides who the patient is: a match links the booking to the
 * existing record (nothing is changed or revealed), otherwise a new patient is created with `source = online` for
 * reception to verify. The booking waits for approval unless the clinic auto-confirms. The returned token is the only
 * copy of the change/cancel secret; only its hash is stored.
 */
export async function createOnlineBooking(
  tx: Tx,
  clinic: PublicClinic,
  input: OnlineBookingInput,
  now = new Date(),
): Promise<OnlineBookingResult> {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) return { ok: false, error: "invalid_name" };
  const phone = normalizePhone(input.phone);
  if (!phone) return { ok: false, error: "invalid_phone" };
  if (!input.consent) return { ok: false, error: "consent_required" };

  // At most two future online bookings per phone.
  const [{ n }] = await tx
    .select({ n: count() })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .where(
      and(
        eq(patients.phone, phone),
        eq(appointments.source, "online"),
        isNull(appointments.deletedAt),
        inArray(appointments.status, ["booked", "confirmed"]),
        gt(appointments.startsAt, now),
      ),
    );
  if (Number(n) >= 2) return { ok: false, error: "too_many_bookings" };

  // Match by phone, else create an unverified online patient.
  const [existing] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(and(eq(patients.phone, phone), isNull(patients.deletedAt)));
  // Someone already on the bundle uses one of its remaining sessions; nothing on the page says so.
  let serviceId = input.serviceId;
  let startsBundle: string | null = null;
  if (input.bundleId) {
    const bundle = await onlineBundle(tx, input.bundleId, input.serviceId);
    if (!bundle || input.extraServiceIds?.length) return { ok: false, error: "slot_taken" };
    const left = existing ? await bundleLeft(tx, existing.id, bundle.id, now) : [];
    if (left.length === 0) startsBundle = bundle.id;
    else if (!left.includes(serviceId)) serviceId = left[0];
  }

  const slot = await chooseSlot(
    tx,
    clinic,
    {
      serviceId,
      extraServiceIds: input.extraServiceIds,
      bundleId: input.bundleId,
      practitionerId: input.practitionerId,
    },
    input.startsAt,
    now,
  );
  if (!slot) return { ok: false, error: "slot_taken" };

  let patientId = existing?.id;
  if (!patientId) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${clinic.id}))`);
    const [{ next }] = await tx
      .select({ next: sql<number>`coalesce(max(${patients.fileNo}), 0) + 1` })
      .from(patients);
    const [row] = await tx
      .insert(patients)
      .values({
        clinicId: clinic.id,
        fileNo: Number(next),
        nameAr: name,
        phone,
        phoneKey: phoneSearchKey(phone),
        alerts: { allergies: [], conditions: [], medications: [] },
        whatsappOptIn: input.whatsappOptIn,
        dataConsentAt: now,
        source: "online",
      })
      .returning({ id: patients.id });
    patientId = row.id;
  }

  const token = newToken();
  const pending = clinic.settings.requireApproval;
  try {
    const id = await tx.transaction(async (sp) => {
      const [row] = await sp
        .insert(appointments)
        .values({
          clinicId: clinic.id,
          branchId: clinic.branchId,
          patientId: patientId!,
          practitionerId: slot.practitionerId,
          serviceId,
          bundleId: startsBundle,
          extraServiceIds: extrasOf(serviceId, input.extraServiceIds),
          startsAt: input.startsAt,
          endsAt: slot.endsAt,
          status: pending ? "booked" : "confirmed",
          confirmedAt: pending ? null : now,
          pendingApproval: pending,
          source: "online",
          bookedName: name,
          reminderOptIn: input.whatsappOptIn,
          manageTokenHash: sha(token),
        })
        .returning({ id: appointments.id });
      return row.id;
    });
    await auditPublic(tx, clinic.id, "appointment.online_book", id, patientId);
    return { ok: true, token, appointmentId: id, pending, startsAt: input.startsAt };
  } catch (error) {
    if (isOverlap(error)) return { ok: false, error: "slot_taken" };
    throw error;
  }
}

// ───────────────────────── the patient's link ─────────────────────────

export type ManagedBooking = {
  branch: Pick<PublicClinic, "branchId" | "address" | "phone" | "mapUrl" | "hours">;
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: (typeof appointments.$inferSelect)["status"];
  pending: boolean;
  serviceId: string;
  extraServiceIds: string[];
  bundleId: string | null;
  /** Every booked service, joined with « + ». */
  serviceNameAr: string;
  serviceNameEn: string | null;
  practitionerId: string;
  practitionerName: string;
  /** Null when the clinic hides prices from patients. */
  priceFils: number | null;
  /** Still early enough to change or cancel online. */
  canChange: boolean;
};

/** The booking behind a change/cancel link, or null for an unknown, malformed or non-online token. */
export async function bookingByToken(
  tx: Tx,
  clinic: PublicClinic,
  token: string,
  now = new Date(),
): Promise<ManagedBooking | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await tx
    .select({
      a: appointments,
      branch: branches,
      svc: services,
      bundle: bundles,
      practitionerName: users.name,
    })
    .from(appointments)
    .leftJoin(bundles, eq(bundles.id, appointments.bundleId))
    .innerJoin(branches, eq(branches.id, appointments.branchId))
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .innerJoin(members, eq(members.id, appointments.practitionerId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(appointments.manageTokenHash, sha(token)),
        gt(appointments.endsAt, now),
        eq(appointments.source, "online"),
        isNull(appointments.deletedAt),
      ),
    );
  if (!row) return null;
  const extra = row.a.extraServiceIds;
  const names = await withExtraNames(tx);
  const extraPrices = extra.length
    ? await tx.select({ priceFils: services.priceFils }).from(services).where(inArray(services.id, extra))
    : [];
  const open = row.a.status === "booked" || row.a.status === "confirmed";
  return {
    branch: {
      branchId: row.branch.id,
      address: row.branch.address,
      phone: row.branch.phone,
      mapUrl: row.branch.mapUrl,
      hours: row.branch.workingHours ?? {},
    },
    id: row.a.id,
    startsAt: row.a.startsAt,
    endsAt: row.a.endsAt,
    status: row.a.status,
    pending: row.a.pendingApproval,
    serviceId: row.svc.id,
    extraServiceIds: extra,
    bundleId: row.a.bundleId,
    serviceNameAr: row.bundle?.nameAr ?? names(row.svc.nameAr, extra),
    serviceNameEn: row.bundle
      ? row.bundle.nameEn
      : row.svc.nameEn
        ? names(row.svc.nameEn, extra, "en")
        : null,
    practitionerId: row.a.practitionerId,
    practitionerName: row.practitionerName,
    priceFils: clinic.settings.showPrices
      ? row.bundle
        ? row.bundle.priceFils
        : extraPrices.reduce((sum, s) => sum + s.priceFils, row.svc.priceFils)
      : null,
    canChange:
      !row.branch.deletedAt &&
      open &&
      row.a.startsAt.getTime() - now.getTime() >= clinic.settings.minNoticeMin * MIN,
  };
}

export type ManageResult = { ok: true } | { ok: false; error: "not_found" | "too_late" | "slot_taken" };

export async function cancelByToken(
  tx: Tx,
  clinic: PublicClinic,
  token: string,
  now = new Date(),
): Promise<ManageResult> {
  const b = await bookingByToken(tx, clinic, token, now);
  if (!b) return { ok: false, error: "not_found" };
  if (!b.canChange) return { ok: false, error: "too_late" };
  await tx
    .update(appointments)
    .set({ status: "cancelled", pendingApproval: false })
    .where(eq(appointments.id, b.id));
  await auditPublic(tx, clinic.id, "appointment.online_cancel", b.id);
  return { ok: true };
}

/**
 * Moves the booking to another free slot for the same service. It needs approval again when the clinic requires it
 * (a moved confirmed appointment goes back to «booked», as for staff).
 */
export async function changeByToken(
  tx: Tx,
  clinic: PublicClinic,
  token: string,
  startsAt: Date,
  practitionerId: string | null,
  now = new Date(),
): Promise<ManageResult> {
  const b = await bookingByToken(tx, clinic, token, now);
  if (!b) return { ok: false, error: "not_found" };
  if (!b.canChange) return { ok: false, error: "too_late" };
  const slot = await chooseSlot(
    tx,
    { ...clinic, ...b.branch },
    {
      serviceId: b.serviceId,
      extraServiceIds: b.extraServiceIds,
      bundleId: b.bundleId,
      practitionerId,
      exceptAppointmentId: b.id,
    },
    startsAt,
    now,
  );
  if (!slot) return { ok: false, error: "slot_taken" };
  const pending = clinic.settings.requireApproval;
  try {
    await tx.transaction((sp) =>
      sp
        .update(appointments)
        .set({
          startsAt,
          endsAt: slot.endsAt,
          practitionerId: slot.practitionerId,
          status: pending ? "booked" : "confirmed",
          confirmedAt: pending ? null : now,
          pendingApproval: pending,
        })
        .where(eq(appointments.id, b.id)),
    );
  } catch (error) {
    if (isOverlap(error)) return { ok: false, error: "slot_taken" };
    throw error;
  }
  await auditPublic(tx, clinic.id, "appointment.online_change", b.id);
  return { ok: true };
}

// ───────────────────────── staff: approvals ─────────────────────────

export type Actor = { clinicId: string; userId: string; memberId: string; role: RoleKey };
const asMember = (a: Actor) => ({ id: a.memberId, role: a.role });
const base = (a: Actor) => ({ clinicId: a.clinicId, actorUserId: a.userId, actorRole: a.role });

export type PendingBooking = {
  branchName: string;
  id: string;
  startsAt: Date;
  patientId: string;
  patientName: string;
  patientPhone: string;
  newPatient: boolean;
  /** The name typed when booking, only when it differs from the patient's file name (a phone-number match with another name). */
  bookedName: string | null;
  serviceNameAr: string;
  practitionerId: string;
  practitionerName: string;
};

/** Online bookings waiting for a yes or no. Doctors (own scope) see only their own. */
export async function pendingApprovals(tx: Tx, a: Actor): Promise<PendingBooking[]> {
  const grant = grantOf(asMember(a), "appointments.view_book");
  if (!grant) throw new ForbiddenError();
  const rows = await tx
    .select({
      branchName: branches.name,
      id: appointments.id,
      startsAt: appointments.startsAt,
      patientId: patients.id,
      patientName: patients.nameAr,
      patientPhone: patients.phone,
      source: patients.source,
      verified: patients.onlineVerifiedAt,
      bookedName: appointments.bookedName,
      serviceNameAr: services.nameAr,
      extraServiceIds: appointments.extraServiceIds,
      practitionerId: appointments.practitionerId,
      practitionerName: users.name,
    })
    .from(appointments)
    .innerJoin(branches, eq(branches.id, appointments.branchId))
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .innerJoin(members, eq(members.id, appointments.practitionerId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(appointments.pendingApproval, true),
        isNull(appointments.deletedAt),
        eq(appointments.status, "booked"),
        gt(appointments.startsAt, new Date(Date.now() - 86_400_000)),
        grant.level === "own" ? eq(appointments.practitionerId, a.memberId) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt));
  const names = await withExtraNames(tx);
  return rows.map((r) => ({
    branchName: r.branchName,
    id: r.id,
    startsAt: r.startsAt,
    patientId: r.patientId,
    patientName: r.patientName,
    patientPhone: r.patientPhone,
    newPatient: r.source === "online" && r.verified === null,
    bookedName:
      r.bookedName && r.bookedName.trim().toLowerCase() !== r.patientName.trim().toLowerCase()
        ? r.bookedName
        : null,
    serviceNameAr: names(r.serviceNameAr, r.extraServiceIds),
    practitionerId: r.practitionerId,
    practitionerName: r.practitionerName,
  }));
}

export type DecideResult = { ok: true } | { ok: false; error: "not_found" };

async function decide(tx: Tx, a: Actor, id: string, yes: boolean, now: Date): Promise<DecideResult> {
  const [appt] = await tx
    .select()
    .from(appointments)
    .where(
      and(eq(appointments.id, id), eq(appointments.pendingApproval, true), isNull(appointments.deletedAt)),
    );
  if (!appt) return { ok: false, error: "not_found" };
  if (
    !can(asMember(a), "appointments.view_book", {
      mode: "write",
      ownedByMember: appt.practitionerId === a.memberId,
    })
  )
    throw new ForbiddenError();
  await tx
    .update(appointments)
    .set(
      yes
        ? { pendingApproval: false, status: "confirmed", confirmedAt: now }
        : { pendingApproval: false, status: "cancelled" },
    )
    .where(eq(appointments.id, id));
  await audit(tx, {
    ...base(a),
    action: yes ? "appointment.online_approve" : "appointment.online_decline",
    entity: "appointment",
    entityId: id,
    patientId: appt.patientId,
  });
  return { ok: true };
}

export const approveBooking = (tx: Tx, a: Actor, id: string, now = new Date()) =>
  decide(tx, a, id, true, now);
export const declineBooking = (tx: Tx, a: Actor, id: string, now = new Date()) =>
  decide(tx, a, id, false, now);

/** Reception has checked an online patient's details (a call or a visit). */
export async function verifyOnlinePatient(
  tx: Tx,
  a: Actor,
  patientId: string,
  now = new Date(),
): Promise<DecideResult> {
  if (!can(asMember(a), "patients.manage", { mode: "write" })) throw new ForbiddenError();
  const rows = await tx
    .update(patients)
    .set({ onlineVerifiedAt: now })
    .where(
      and(
        eq(patients.id, patientId),
        eq(patients.source, "online"),
        isNull(patients.onlineVerifiedAt),
        isNull(patients.deletedAt),
      ),
    )
    .returning({ id: patients.id });
  if (rows.length === 0) return { ok: false, error: "not_found" };
  await audit(tx, {
    ...base(a),
    action: "patient.verify_online",
    entity: "patient",
    entityId: patientId,
    patientId,
  });
  return { ok: true };
}

// ───────────────────────── owner: settings ─────────────────────────

function assertOwner(a: Actor, mode: "read" | "write") {
  if (!can(asMember(a), "settings.manage", { mode })) throw new ForbiddenError();
}

export async function getBookingAdmin(tx: Tx, a: Actor) {
  assertOwner(a, "read");
  const [clinic] = await tx
    .select({ settings: clinics.settings, slug: clinics.slug })
    .from(clinics)
    .where(eq(clinics.id, a.clinicId));
  const svc = await tx
    .select({
      id: services.id,
      nameAr: services.nameAr,
      active: services.active,
      bookable: services.isBookableOnline,
    })
    .from(services)
    .orderBy(desc(services.active), asc(services.nameAr));
  const practitioners = await tx
    .select({ id: members.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.isPractitioner, true), eq(members.status, "active")))
    .orderBy(asc(members.createdAt));
  return { settings: bookingSettings(clinic.settings), slug: clinic.slug, services: svc, practitioners };
}

export type SaveBookingResult = { ok: true } | { ok: false; error: "invalid" | "practitioner_not_found" };

export async function saveBookingSettings(tx: Tx, a: Actor, raw: unknown): Promise<SaveBookingResult> {
  assertOwner(a, "write");
  const parsed = bookingSettingsSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const next: BookingSettings = parsed.data;
  if (next.practitionerIds) {
    const found = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(inArray(members.id, next.practitionerIds), eq(members.isPractitioner, true)));
    if (found.length !== new Set(next.practitionerIds).size)
      return { ok: false, error: "practitioner_not_found" };
  }
  const [clinic] = await tx
    .select({ settings: clinics.settings })
    .from(clinics)
    .where(eq(clinics.id, a.clinicId));
  await tx
    .update(clinics)
    .set({ settings: { ...clinic.settings, booking: next } })
    .where(eq(clinics.id, a.clinicId));
  await audit(tx, { ...base(a), action: "settings.booking", entity: "clinic", entityId: a.clinicId });
  return { ok: true };
}

export async function setServiceBookable(
  tx: Tx,
  a: Actor,
  id: string,
  bookable: boolean,
): Promise<{ ok: boolean }> {
  assertOwner(a, "write");
  const rows = await tx
    .update(services)
    .set({ isBookableOnline: bookable })
    .where(eq(services.id, id))
    .returning({ id: services.id });
  if (rows.length === 0) return { ok: false };
  await audit(tx, { ...base(a), action: "settings.service_bookable", entity: "service", entityId: id });
  return { ok: true };
}
