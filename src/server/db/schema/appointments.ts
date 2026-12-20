import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { deletedAt, id, platformRead, tenantIsolation, timestamps } from "./_helpers";
import { branches, clinics, members, patients } from "./clinics";
import { bundles, services } from "./services";

/** docs/DOMAIN.md › State machines › Appointment */
export type AppointmentStatus =
  "booked" | "confirmed" | "arrived" | "in_session" | "completed" | "cancelled" | "no_show";
export type AppointmentSource = "staff" | "online" | "walk_in";

export const appointments = pgTable(
  "appointments",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    /** The practitioner's membership (members.id), not their login. */
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => members.id),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    /** More services booked for the same visit (same doctor, one block). Each is billed when the session ends. */
    /** Booked as a ready bundle: it starts (and is billed) at collection or when this visit ends. */
    bundleId: uuid("bundle_id").references(() => bundles.id),
    extraServiceIds: uuid("extra_service_ids")
      .array()
      .notNull()
      .default(sql`'{}'`),
    room: text("room"),
    /** The room it takes place in (optional). Two appointments in one room at once only warn. */
    /** An online booking the clinic must approve first. The slot stays held meanwhile. */
    pendingApproval: boolean("pending_approval").notNull().default(false),
    /** The name the person typed when booking online. Kept because the booking may attach to an existing patient matched by phone, and reception must see a mismatch. */
    bookedName: text("booked_name"),
    /** SHA-256 of the secret in the patient's change/cancel link (the link itself is never stored). */
    manageTokenHash: text("manage_token_hash"),
    /** Visits booked together with "repeat weekly" share this id (no table: it only groups them). */
    seriesId: uuid("series_id"),
    roomId: uuid("room_id").references((): AnyPgColumn => rooms.id),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: text("status").$type<AppointmentStatus>().notNull().default("booked"),
    source: text("source").$type<AppointmentSource>().notNull().default("staff"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    arrivedAt: timestamp("arrived_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Reception dealt with the bill (a payment or discount) after this visit ended, so it leaves «للدفع». */
    checkedOutAt: timestamp("checked_out_at", { withTimezone: true }),
    note: text("note"),
    /** The staff ticked "send a WhatsApp reminder". Stored only until reminders exist (T7). */
    reminderOptIn: boolean("reminder_opt_in").notNull().default(true),
    createdBy: uuid("created_by"),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (t) => [
    index("appointments_clinic_start_idx").on(t.clinicId, t.startsAt),
    index("appointments_practitioner_start_idx").on(t.clinicId, t.practitionerId, t.startsAt),
    index("appointments_patient_idx").on(t.clinicId, t.patientId),
    index("appointments_series_idx").on(t.clinicId, t.seriesId),
    index("appointments_manage_token_idx").on(t.manageTokenHash),
    check("appointments_time_order", sql`${t.endsAt} > ${t.startsAt}`),
    tenantIsolation(),
    // Counts only for the super-admin reports: the platform role is granted a few non-personal columns (grants migration).
    platformRead("appointments_platform_count"),
  ],
);

/** A treatment room of a branch. Never deleted: switch it off. */
export const rooms = pgTable(
  "rooms",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("rooms_clinic_idx").on(t.clinicId), tenantIsolation()],
);

/**
 * Time nobody can be booked: a holiday, a course, a doctor's day off. Whole clinic (practitioner_id null) or one
 * practitioner; once (starts_at..ends_at) or every week (weekday, from_min..to_min, optionally between two dates).
 * Removed with `deleted_at`.
 */
export type BlockKind = "once" | "weekly";
export const calendarBlocks = pgTable(
  "calendar_blocks",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    practitionerId: uuid("practitioner_id").references(() => members.id),
    kind: text("kind").$type<BlockKind>().notNull(),
    reason: text("reason").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    /** Weekly: `sat`…`fri`, minutes from local midnight. */
    weekday: text("weekday"),
    fromMin: integer("from_min"),
    toMin: integer("to_min"),
    activeFrom: date("active_from"),
    activeUntil: date("active_until"),
    createdBy: uuid("created_by").notNull(),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (t) => [
    index("calendar_blocks_clinic_idx").on(t.clinicId),
    check(
      "calendar_blocks_shape",
      sql`(${t.kind} = 'once' and ${t.startsAt} is not null and ${t.endsAt} is not null and ${t.endsAt} > ${t.startsAt})
        or (${t.kind} = 'weekly' and ${t.weekday} is not null and ${t.fromMin} is not null and ${t.toMin} is not null and ${t.fromMin} >= 0 and ${t.toMin} <= 1440 and ${t.toMin} > ${t.fromMin})`,
    ),
    tenantIsolation(),
  ],
);
