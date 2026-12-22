import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Grant, PermissionKey, RoleKey } from "@/server/permissions/matrix";
import {
  appUser,
  currentClinicId,
  deletedAt,
  id,
  platformAdmin,
  platformInsert,
  platformRead,
  tenantIsolation,
  timestamps,
} from "./_helpers";
import { users } from "./auth";

/** docs/DOMAIN.md › Clinic lifecycle */
export type ClinicStatus = "trial" | "active" | "past_due" | "read_only" | "suspended" | "archived";
export type Plan = "basic" | "pro" | "custom";
export type SpecialtyPack = "dental" | "physio" | "general" | (string & {});

export const clinics = pgTable(
  "clinics",
  {
    id: id(),
    slug: text("slug").notNull().unique(),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    specialtyPack: text("specialty_pack").$type<SpecialtyPack>().notNull().default("general"),
    brandColor: text("brand_color").notNull().default("#0F5E58"),
    logoKey: text("logo_key"),
    plan: text("plan").$type<Plan>().notNull().default("basic"),
    status: text("status").$type<ClinicStatus>().notNull().default("active"),
    /** Unused since 2026-12-04 (no trial; migration 0061 cleared it). Kept so old exports and rows still read. */
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    paidUntil: timestamp("paid_until", { withTimezone: true }),
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
    /** Practitioner seats bought on top of the plan (+5 JD each, PLAN §10). */
    extraPractitioners: integer("extra_practitioners").notNull().default(0),
    /** Branches bought above the plan's (Pro, phase 6); set by the platform. */
    extraBranches: integer("extra_branches").notNull().default(0),
    /** Storage override in GB (custom deals); null = the plan's limit. */
    storageLimitGb: integer("storage_limit_gb"),
    /** The clinic's contact phone for TebbDesk (E.164), set by the platform; not shown to patients. */
    contactPhone: text("contact_phone"),
    /**
     * How WhatsApp messages go out (docs/WHATSAPP-AUTOMATION-PLAN.md). Set by the platform only: the app role has no
     * UPDATE on this column (column grants, migration 0045). `automatic` needs a saved provider key.
     */
    whatsappMode: text("whatsapp_mode").$type<"manual" | "automatic">().notNull().default("manual"),
    ...timestamps,
  },
  () => [
    // Clinic identity (name, slug, colour, status) is not patient data: the app may look any clinic
    // up by slug to resolve the tenant from the Host header. Edits only for the current clinic.
    pgPolicy("clinics_read", { as: "permissive", to: appUser, for: "select", using: sql`true` }),
    // The platform creates clinics and manages their plan and lifecycle (src/features/admin).
    pgPolicy("clinics_platform", {
      as: "permissive",
      to: platformAdmin,
      for: "all",
      using: sql`true`,
      withCheck: sql`true`,
    }),
    pgPolicy("clinics_update_own", {
      as: "permissive",
      to: appUser,
      for: "update",
      using: sql`id = ${currentClinicId}`,
      withCheck: sql`id = ${currentClinicId}`,
    }),
  ],
);

export const branches = pgTable(
  "branches",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    name: text("name").notNull(),
    address: text("address"),
    mapUrl: text("map_url"),
    phone: text("phone"),
    /** { sat: [["09:00","13:00"],["14:00","18:00"]], … } in local wall-clock time */
    workingHours: jsonb("working_hours").$type<Record<string, [string, string][]>>().notNull().default({}),
    timezone: text("timezone").notNull().default("Asia/Amman"),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (t) => [
    index("branches_clinic_idx").on(t.clinicId),
    tenantIsolation(),
    platformRead("branches_platform_read"),
    platformInsert("branches_platform_insert"),
  ],
);

/**
 * A clinic's own role grants, one of two kinds (docs/DOMAIN.md › Custom roles):
 * - `builtin = true`: the clinic's edit of a default role (`base_role`). Members on that role without a clinic role
 *   use these grants in this clinic only. At most one live row per default role; "reset" archives it.
 * - `builtin = false`: a role the clinic made for itself (phase 5; no new ones since 2026-12-05, existing ones keep
 *   working). A member with `custom_role_id` uses its grants.
 * Either replaces the default matrix (src/server/permissions/custom-grants.ts). The owner and co-owner roles can't be
 * customised. Archived, not deleted.
 */
export const clinicRoles = pgTable(
  "clinic_roles",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    baseRole: text("base_role").$type<Exclude<RoleKey, "owner" | "co_owner">>().notNull(),
    grants: jsonb("grants").$type<Partial<Record<PermissionKey, Grant>>>().notNull().default({}),
    /** The clinic's edit of the default role `base_role` (not a role of its own). */
    builtin: boolean("builtin").notNull().default(false),
    createdBy: text("created_by").references(() => users.id),
    ...timestamps,
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    index("clinic_roles_clinic_idx").on(t.clinicId),
    uniqueIndex("clinic_roles_builtin_uq")
      .on(t.clinicId, t.baseRole)
      .where(sql`${t.builtin} and ${t.archivedAt} is null`),
    tenantIsolation(),
  ],
);

export type MemberStatus = "invited" | "active" | "disabled";

export const members = pgTable(
  "members",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").$type<RoleKey>().notNull(),
    /** A clinic-made role; its grants replace the default matrix for this member. `role` keeps its base role. */
    customRoleId: uuid("custom_role_id").references(() => clinicRoles.id),
    isPractitioner: boolean("is_practitioner").notNull().default(false),
    branchIds: uuid("branch_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** Overrides the role's default discount limit (docs/DOMAIN.md › Roles and permissions). */
    discountLimitPct: integer("discount_limit_pct"),
    /** This practitioner's own working hours (same shape as the branch's). Null = the branch's hours apply. */
    workingHours: jsonb("working_hours").$type<Record<string, [string, string][]> | null>(),
    status: text("status").$type<MemberStatus>().notNull().default("invited"),
    ...timestamps,
  },
  (t) => [
    unique("members_clinic_user_uq").on(t.clinicId, t.userId),
    tenantIsolation(),
    platformRead("members_platform_read"),
    platformInsert("members_platform_insert"),
  ],
);

export type PatientAlerts = { allergies: string[]; conditions: string[]; medications: string[] };

export const patients = pgTable(
  "patients",
  {
    id: id(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id),
    /** Per-clinic file number shown to staff («ملف ١٠٤٢»). */
    fileNo: integer("file_no").notNull(),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en"),
    /** E.164, e.g. +962791234567 */
    phone: text("phone").notNull(),
    /** Last 9 digits, for search (src/lib/format.ts › phoneSearchKey). */
    phoneKey: text("phone_key").notNull(),
    nationalId: text("national_id"),
    dob: date("dob"),
    sex: text("sex").$type<"male" | "female">(),
    emergencyContact: jsonb("emergency_contact").$type<{ name: string; phone: string; relation?: string }>(),
    insurance: text("insurance"),
    alerts: jsonb("alerts")
      .$type<PatientAlerts>()
      .notNull()
      .default({ allergies: [], conditions: [], medications: [] }),
    whatsappOptIn: boolean("whatsapp_opt_in").notNull().default(false),
    dataConsentAt: timestamp("data_consent_at", { withTimezone: true }),
    source: text("source").$type<"staff" | "online">().notNull().default("staff"),
    /** Online patients are unverified until reception has checked the details (a call or a visit). */
    onlineVerifiedAt: timestamp("online_verified_at", { withTimezone: true }),
    /** The treating doctor (الطبيب المعالج): a label and a list filter, not an access rule (PLAN decisions log). */
    treatingMemberId: uuid("treating_member_id").references(() => members.id),
    createdBy: uuid("created_by"),
    ...timestamps,
    deletedAt: deletedAt(),
  },
  (t) => [
    unique("patients_clinic_file_no_uq").on(t.clinicId, t.fileNo),
    index("patients_clinic_phone_key_idx").on(t.clinicId, t.phoneKey),
    index("patients_clinic_treating_idx").on(t.clinicId, t.treatingMemberId),
    tenantIsolation(),
    // Counts only: the platform role is granted clinic_id and deleted_at, no other column (grants migration).
    platformRead("patients_platform_count"),
  ],
);
