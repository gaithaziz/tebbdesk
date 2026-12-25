import {
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { appointments } from "./appointments";
import { deletedAt, id, platformRead, removal, tenantIsolation, timestamps } from "./_helpers";
import { clinics, members, patients } from "./clinics";

/** What actually happened at an attended appointment (or a walk-in): one per patient, practitioner and day. */
export const visits = pgTable(
  "visits",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => members.id),
    appointmentId: uuid("appointment_id").references(() => appointments.id),
    /** Local (Asia/Amman) day of the visit. */
    date: date("date").notNull(),
    formResponses: jsonb("form_responses").$type<Record<string, unknown>>().notNull().default({}),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (t) => [
    unique("visits_patient_practitioner_day_uq").on(t.clinicId, t.patientId, t.practitionerId, t.date),
    index("visits_clinic_patient_idx").on(t.clinicId, t.patientId),
    tenantIsolation(),
  ],
);

/** A note on a visit. Once signed it is locked; corrections are new rows that point at the original. */
export const clinicalNotes = pgTable(
  "clinical_notes",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    visitId: uuid("visit_id")
      .notNull()
      .references(() => visits.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    authorId: uuid("author_id")
      .notNull()
      .references(() => members.id),
    body: text("body").notNull(),
    templateKey: text("template_key"),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    /** Set on an amendment: the signed note it corrects. */
    amendsNoteId: uuid("amends_note_id"),
    ...timestamps,
    ...removal(),
  },
  (t) => [index("clinical_notes_clinic_patient_idx").on(t.clinicId, t.patientId), tenantIsolation()],
);

/**
 * A filled-in form (docs/MVP-COMPLETION-PLAN.md › M2.2): one row per form on a visit, values validated against the
 * template at write time. Signing locks it like a note; a correction is a new signed row that points at the original.
 * (Replaces the idea of one `visits.form_responses` blob, so each form can be signed, amended and audited separately.)
 */
export const formEntries = pgTable(
  "form_entries",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    visitId: uuid("visit_id")
      .notNull()
      .references(() => visits.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    authorId: uuid("author_id")
      .notNull()
      .references(() => members.id),
    templateKey: text("template_key").notNull(),
    templateVersion: integer("template_version").notNull(),
    values: jsonb("values").$type<Record<string, unknown>>().notNull().default({}),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    amendsEntryId: uuid("amends_entry_id"),
    ...timestamps,
    ...removal(),
  },
  (t) => [index("form_entries_clinic_patient_idx").on(t.clinicId, t.patientId), tenantIsolation()],
);

/** One reading of a tracked measurement (pain score, range of motion, weight…). Added when a form is signed or by hand; never edited. */
export const trackedMeasurements = pgTable(
  "tracked_measurements",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    key: text("key").notNull(),
    value: doublePrecision("value").notNull(),
    unit: text("unit").notNull(),
    measuredOn: date("measured_on").notNull(),
    sourceEntryId: uuid("source_entry_id").references(() => formEntries.id),
    createdBy: uuid("created_by"),
    ...timestamps,
    ...removal(),
  },
  (t) => [
    index("tracked_measurements_idx").on(t.clinicId, t.patientId, t.key, t.measuredOn),
    tenantIsolation(),
  ],
);

/** The clinic's exercise library (physio): seeded from the pack, extended when a custom exercise is assigned. */
export const exercises = pgTable(
  "exercises",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    instructions: text("instructions").notNull(),
    active: boolean("active").notNull().default(true),
    packKey: text("pack_key"),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t) => [index("exercises_clinic_idx").on(t.clinicId), tenantIsolation()],
);

/**
 * An exercise given to a patient. Name and instructions are copied when it is assigned, so later library edits never
 * change what the patient was given. Stopped, never deleted.
 */
export const exerciseAssignments = pgTable(
  "exercise_assignments",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    exerciseId: uuid("exercise_id").references(() => exercises.id),
    name: text("name").notNull(),
    instructions: text("instructions").notNull(),
    sets: integer("sets"),
    reps: integer("reps"),
    holdSeconds: integer("hold_seconds"),
    timesPerDay: integer("times_per_day"),
    daysPerWeek: integer("days_per_week"),
    note: text("note"),
    startedOn: date("started_on").notNull(),
    stoppedOn: date("stopped_on"),
    createdBy: uuid("created_by"),
    ...timestamps,
    ...removal(),
  },
  (t) => [index("exercise_assignments_idx").on(t.clinicId, t.patientId), tenantIsolation()],
);

/**
 * A prescription is a finished document: written complete, never edited or deleted. A mistake is voided (with a
 * reason) and written again. Items belong to it and are immutable too.
 */
export const prescriptions = pgTable(
  "prescriptions",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    visitId: uuid("visit_id")
      .notNull()
      .references(() => visits.id),
    authorId: uuid("author_id")
      .notNull()
      .references(() => members.id),
    note: text("note"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    ...timestamps,
  },
  (t) => [index("prescriptions_clinic_patient_idx").on(t.clinicId, t.patientId), tenantIsolation()],
);

export const prescriptionItems = pgTable(
  "prescription_items",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    prescriptionId: uuid("prescription_id")
      .notNull()
      .references(() => prescriptions.id),
    position: integer("position").notNull(),
    drug: text("drug").notNull(),
    dose: text("dose"),
    frequency: text("frequency"),
    duration: text("duration"),
    instructions: text("instructions"),
    ...timestamps,
  },
  (t) => [index("prescription_items_idx").on(t.clinicId, t.prescriptionId), tenantIsolation()],
);

export type FindingKind = "pain" | "injury" | "swelling" | "limitation" | "other";

/**
 * The body chart as a log of findings on a region (front or back view). The current picture is the latest entry per
 * region and kind; "resolved" clears one. Append-only, never edited or deleted.
 */
export const bodyFindings = pgTable(
  "body_findings",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    region: text("region").notNull(),
    kind: text("kind").$type<FindingKind>().notNull(),
    status: text("status").$type<"active" | "resolved">().notNull(),
    note: text("note"),
    createdBy: uuid("created_by"),
    ...timestamps,
    ...removal(),
  },
  (t) => [index("body_findings_idx").on(t.clinicId, t.patientId, t.region), tenantIsolation()],
);

/** The starting conditions every clinic's list begins with (Settings › Tooth conditions); clinics rename or add more. */
export type ToothCondition = "healthy" | "decay" | "filling" | "crown" | "root_canal" | "missing" | "implant";
export type ToothStatus = "existing" | "planned" | "done";

/**
 * A clinic's own list of tooth conditions (name and colour), edited by the owner and doctors. A starting condition
 * keeps its `preset` key and shows in the reader's language until someone names it; removing one archives it.
 */
export const dentalConditions = pgTable(
  "dental_conditions",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    preset: text("preset").$type<ToothCondition>(),
    name: text("name"),
    /** #RRGGBB */
    colour: text("colour").notNull(),
    sort: integer("sort").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t) => [
    index("dental_conditions_clinic_idx").on(t.clinicId),
    unique("dental_conditions_preset_uq").on(t.clinicId, t.preset),
    tenantIsolation(),
  ],
);

/**
 * The dental record as a log of findings: a tooth or area written freely ("16", "upper right 6", "bridge 14–16"), a
 * condition and a status. The condition's name and colour are copied onto the entry, so renaming a condition later
 * never rewrites the record. Append-only, never edited or deleted.
 */
export const dentalChartEntries = pgTable(
  "dental_chart_entries",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    tooth: text("tooth").notNull(),
    /** Old entries only (m, d, o, b or l); new ones put a surface in the note. */
    surface: text("surface"),
    /** A starting condition's key, or "custom" with the name in `conditionLabel`. */
    condition: text("condition").notNull(),
    /** The condition's name when it was written (null: the starting condition's translated name). */
    conditionLabel: text("condition_label"),
    colour: text("colour"),
    status: text("status").$type<ToothStatus>().notNull(),
    note: text("note"),
    visitId: uuid("visit_id").references(() => visits.id),
    createdBy: uuid("created_by"),
    ...timestamps,
    ...removal(),
  },
  (t) => [index("dental_chart_clinic_patient_idx").on(t.clinicId, t.patientId, t.tooth), tenantIsolation()],
);

export type PlanItemStatus = "planned" | "booked" | "done" | "cancelled";

/** A patient's treatment plan: phases of priced items, optionally per tooth or area (free text). Items are cancelled, never deleted. */
export const treatmentPlans = pgTable(
  "treatment_plans",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    title: text("title").notNull(),
    createdBy: uuid("created_by"),
    ...timestamps,
    ...removal(),
  },
  (t) => [index("treatment_plans_clinic_patient_idx").on(t.clinicId, t.patientId), tenantIsolation()],
);

export const planItems = pgTable(
  "plan_items",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    planId: uuid("plan_id")
      .notNull()
      .references(() => treatmentPlans.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    phase: integer("phase").notNull().default(1),
    description: text("description").notNull(),
    /** The tooth or area as written ("16", "upper right 6"), or null for the whole mouth / non-dental items. */
    tooth: text("tooth"),
    priceFils: bigint("price_fils", { mode: "number" }).notNull(),
    status: text("status").$type<PlanItemStatus>().notNull().default("planned"),
    appointmentId: uuid("appointment_id").references(() => appointments.id),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    ...timestamps,
    ...removal(),
  },
  (t) => [index("plan_items_plan_idx").on(t.clinicId, t.planId), tenantIsolation()],
);

export type FileKind = "xray" | "photo" | "pdf" | "consent" | "other";
export const FILE_KINDS: FileKind[] = ["xray", "photo", "consent", "pdf", "other"];

/**
 * A clinic's own folders for patient files, managed by the owner (Settings › File folders): rename, reorder, add,
 * hide. A clinic starts with one folder per file kind (`preset`), written the first time the list is read; a preset
 * folder shows in the reader's language until someone names it. Hiding a folder takes it off the upload buttons; its
 * files stay in it. Folders are display only: storage keys never contain a folder or its name.
 */
export const fileFolders = pgTable(
  "file_folders",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    preset: text("preset").$type<FileKind>(),
    name: text("name"),
    sort: integer("sort").notNull().default(0),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t) => [
    index("file_folders_clinic_idx").on(t.clinicId),
    unique("file_folders_preset_uq").on(t.clinicId, t.preset),
    tenantIsolation(),
  ],
);

/** Metadata for a file in object storage. `uploadedAt` stays null until the upload is confirmed. */
export const files = pgTable(
  "files",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id").references(() => patients.id),
    kind: text("kind").$type<FileKind>().notNull(),
    /** The clinic's folder it is filed in; null = the preset folder of its `kind` (files from before folders, X-rays
     * from the Teeth tab, order results, progress photos). */
    folderId: uuid("folder_id").references(() => fileFolders.id),
    storageKey: text("storage_key").notNull(),
    mime: text("mime").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    /** Display name only (never part of the storage key). */
    originalName: text("original_name"),
    /** The tooth or area an X-ray is of, written freely like the dental record. */
    tooth: text("tooth"),
    /** Body region of a photo (src/features/body/regions.ts), for photo series. */
    region: text("region"),
    uploadedBy: uuid("uploaded_by").references(() => members.id),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    ...timestamps,
    // Removed from the record: deleted_at (also counts for storage, src/features/subscription/storage-use.ts).
    deletedAt: deletedAt(),
    deletedBy: uuid("deleted_by"),
    deleteReason: text("delete_reason"),
  },
  (t) => [
    index("files_clinic_patient_idx").on(t.clinicId, t.patientId),
    unique("files_storage_key_uq").on(t.storageKey),
    tenantIsolation(),
    // Storage totals only: the platform role is granted clinic_id, size_bytes and deleted_at (grants migration).
    platformRead("files_platform_storage"),
  ],
);

/** `dental_lab`: work sent to a dental laboratory (a crown, a denture), apart from blood tests (`lab`). */
export type OrderType = "lab" | "dental_lab" | "imaging" | "other";
export type OrderStatus = "requested" | "scheduled" | "result_uploaded" | "reviewed";

/** A requested test or imaging, with a result file to upload and a doctor's review. */
export const orders = pgTable(
  "orders",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    visitId: uuid("visit_id").references(() => visits.id),
    type: text("type").$type<OrderType>().notNull(),
    name: text("name").notNull(),
    status: text("status").$type<OrderStatus>().notNull().default("requested"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    resultFileId: uuid("result_file_id").references(() => files.id),
    /** Dental lab work (a crown, a denture…): which lab, which tooth, and when it left and came back (Amman days). */
    labName: text("lab_name"),
    tooth: text("tooth"),
    sentOn: date("sent_on"),
    receivedOn: date("received_on"),
    requestedBy: uuid("requested_by").references(() => members.id),
    reviewedBy: uuid("reviewed_by").references(() => members.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    ...timestamps,
    ...removal(),
  },
  (t) => [index("orders_clinic_patient_idx").on(t.clinicId, t.patientId), tenantIsolation()],
);

export type ExportStatus = "queued" | "running" | "ready" | "failed";

/**
 * A request for all of a clinic's data as CSV tables and files, built by a background job and downloaded through
 * short-lived signed links. `parts` lists the ZIP objects in storage. Audited; the objects expire (storage lifecycle rule).
 */
export const dataExports = pgTable(
  "data_exports",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => members.id),
    status: text("status").$type<ExportStatus>().notNull().default("queued"),
    parts: jsonb("parts").$type<{ key: string; sizeBytes: number }[]>().notNull().default([]),
    /** Only an error code, never data. */
    error: text("error"),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("data_exports_clinic_idx").on(t.clinicId, t.createdAt), tenantIsolation()],
);
